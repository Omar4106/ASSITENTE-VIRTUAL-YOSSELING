// node --test tests/artifacts.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');
const JSZip = require('jszip');
const mammoth = require('mammoth');

const cache = new Map();
function load(path, mocks = {}, globals = {}) {
  const source = readFileSync(resolve(__dirname, '..', path + '.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const exports = {};
  compileFunction(outputText, ['require', 'exports', ...Object.keys(globals)])(name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (!name.startsWith('@/')) return require(name);
    if (!cache.has(name)) cache.set(name, load(name.slice(2)));
    return cache.get(name);
  }, exports, ...Object.values(globals));
  return exports;
}

const { detectArtifactIntent, uniqueArtifactPath, buildFallbackArtifactContent } = load('lib/artifacts');
const { parsePresentation } = load('lib/artifact-markdown');
const { OFFICE_STARTERS, templateFields, fillTemplate } = load('lib/artifact-templates');
const { POST } = load('app/api/artifacts/export/route');
const request = body => new Request('http://localhost/api/artifacts/export', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
});
const input = {
  title: 'Prueba',
  content: '# Acción & diseño\n\n**Resumen** <script>texto</script>\n\n## Equipo\n\n| Tarea | Responsable |\n| --- | --- |\n| Revisar | Ana |\n\n[Fuente](https://example.org/?a=1&b=2)\n\n> Notas: Solo para el ponente.',
};

test('se distingue una plantilla de una pregunta o un destino explícito', () => {
  assert.equal(detectArtifactIntent('Hazme una plantilla de turnos'), 'docx');
  assert.equal(detectArtifactIntent('Plantilla de contrato en Word'), 'docx');
  assert.equal(detectArtifactIntent('¿Cómo crear una plantilla en Word?'), null);
  assert.equal(detectArtifactIntent('Crea un informe sobre PowerPoint en Word'), 'docx');
  assert.equal(detectArtifactIntent('Crea una plantilla de presentación en PowerPoint'), 'pptx');
  assert.equal(detectArtifactIntent('Crea una plantilla de inventario en Excel'), 'xlsx');
  for (const starter of OFFICE_STARTERS) {
    assert.notEqual(uniqueArtifactPath(starter.path, [starter.path]), starter.path);
  }
});

test('una plantilla se rellena en una sola pasada sin sustituir enlaces ni dejar HTML activo', () => {
  const original = '[Nombre] y [Nombre] · [Correo] · [Nombre](https://example.org) · [ ] · [1]';
  const values = new Map([['Nombre', 'Ana [Correo]'], ['Correo', '<b>']]);
  assert.deepEqual(templateFields(original), ['Nombre', 'Correo']);
  assert.equal(fillTemplate(original, values), 'Ana [Correo] y Ana [Correo] · ‹b› · [Nombre](https://example.org) · [ ] · [1]');
  const doc = buildFallbackArtifactContent('docx', 'CV', 'Crea una plantilla de currículum', '');
  assert.ok(templateFields(doc).includes('Puesto'));
  const slides = buildFallbackArtifactContent('pptx', 'Tema', 'Crea una plantilla de 3 diapositivas', '');
  assert.equal(parsePresentation(slides, 'Tema').length, 3);
});

test('Word nativo conserva texto editable, tablas, enlaces y caracteres especiales', async () => {
  const result = await POST(request({ kind: 'docx', ...input }));
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-type'), /wordprocessingml/);
  const buffer = Buffer.from(await result.arrayBuffer());
  const docx = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const xml = await docx.file('word/document.xml').async('string');
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /<w:b\/>/);
  assert.doesNotMatch(xml, /<script>/);
  assert.match(await docx.file('word/_rels/document.xml.rels').async('string'), /a=1&amp;b=2/);
  const text = await mammoth.extractRawText({ buffer });
  assert.match(text.value, /Acción & diseño/);
  assert.match(text.value, /Ana/);
  assert.match(text.value, /<script>texto<\/script>/);
});

test('PowerPoint conserva portada, viñetas, Unicode y notas fuera de la diapositiva', async () => {
  const bullets = Array.from({ length: 9 }, (_, i) => '- Acción ' + (i + 1)).join('\n');
  const content = '# Portada\nTexto\n\n## 東京\n' + bullets + '\n> Notas: No proyectar este mensaje';
  const slides = parsePresentation(content, 'Título');
  assert.equal(slides.length, 2);
  assert.equal(slides[1].bullets.length, 9);
  const result = await POST(request({ kind: 'pptx', title: 'Ejemplo', content }));
  assert.equal(result.status, 200);
  const pptx = await JSZip.loadAsync(await result.arrayBuffer(), { checkCRC32: true });
  assert.equal(pptx.file(/^ppt\/slides\/slide\d+.xml$/).length, slides.length);
  assert.match(await pptx.file('ppt/presentation.xml').async('string'), /cx="12192000" cy="6858000"/);
  const slide = await pptx.file('ppt/slides/slide2.xml').async('string');
  assert.match(slide, /東京/);
  assert.match(slide, /Acción 9/);
  assert.doesNotMatch(slide, /No proyectar/);
  assert.match(await pptx.file('ppt/notesSlides/notesSlide2.xml').async('string'), /No proyectar/);
});

test('las exportaciones PDF y Excel siguen produciendo archivos reales', async () => {
  const pdf = await POST(request({ kind: 'pdf', ...input }));
  assert.equal(pdf.status, 200);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  const xlsx = await POST(request({ kind: 'xlsx', ...input }));
  assert.equal(xlsx.status, 200);
  const zip = await JSZip.loadAsync(await xlsx.arrayBuffer());
  assert.ok(zip.file('xl/workbook.xml'));
});

test('rechaza contenido vacío o excesivo y fuerza descarga segura de HTML', async () => {
  assert.equal((await POST(request({ kind: 'word', content: '' }))).status, 400);
  assert.equal((await POST(request({ kind: 'word', content: 'x'.repeat(400001) }))).status, 413);
  const html = await POST(request({ kind: 'web', content: '<p>hola</p>' }));
  assert.match(html.headers.get('content-disposition'), /^attachment/);
  assert.match(html.headers.get('content-security-policy'), /sandbox/);
});

test('una diapositiva solicitada y preferencias fuera del rol de sistema', async () => {
  let messages;
  const route = load('app/api/artifacts/handler', {
    '@/lib/freellmapi': {
      getFreeLlmApiConfig: () => ({ baseUrl: 'https://invalid.example', apiKey: 'dummy' }),
      freeLlmAuthHeaders: () => ({}), getFreeLlmApiModel: () => 'test',
    },
  }, {
    fetch: async (_path, options) => {
      messages = JSON.parse(options.body).messages;
      return Response.json({ choices: [{ message: { content: '# Una\nHola\n# Dos\nExtra' } }] });
    },
  });
  const response = await route.POST(request({ kind: 'pptx', instructions: 'Crea 1 diapositiva', systemPrompt: 'Preferencia de prueba' }));
  const result = await response.json();
  assert.equal(result.usedFallback, false);
  assert.doesNotMatch(messages[0].content, /Preferencia de prueba/);
  assert.match(messages[1].content, /Preferencia de prueba/);
  assert.equal(parsePresentation(result.artifact.content, 'Título').length, 1);
});

test('las peticiones de seguimiento en español distinguen edición y creación', () => {
  const { detectArtifactFollowUpIntent: intent } = load('lib/artifacts');
  for (const prompt of ['Agrégale más texto', 'añade más información', 'Más texto por favor',
    'Quiero que le agregues más texto', '¿Podrías añadirle una conclusión?', 'Hazla más larga',
    'Ahora ponle un fondo azul', 'Cambia el color del botón', 'Agrega otra fila']) {
    assert.equal(intent(prompt), 'previous', prompt);
  }
  assert.equal(intent('Agrega otra diapositiva'), 'pptx');
  assert.equal(intent('Corrige la página web'), 'web');
  for (const prompt of ['Crea una presentación', 'Haz otra presentación', 'Haz otro documento', '¿Cómo agrego texto?', 'Cambia mi nombre']) {
    assert.equal(intent(prompt), null, prompt);
  }
});

function editor(content, inspect = () => {}) {
  const route = load('app/api/artifacts/handler', {
    '@/lib/freellmapi': {
      getFreeLlmApiConfig: () => ({baseUrl:'https://invalid.example',apiKey:'dummy'}),
      freeLlmAuthHeaders: () => ({}), getFreeLlmApiModel: () => 'test',
    },
  }, {fetch:async (_url,options) => {
    inspect(JSON.parse(options.body).messages);
    return Response.json({choices:[{message:{content}}]});
  }});
  return body => route.POST(request({editing:true,kind:'pptx',instructions:'Agrega más texto', ...body}));
}

test('editar diapositivas no vuelve a calcular la cantidad del documento desde cero', async () => {
  const existingContent = '# Uno\nInicio\n\n# Dos\nDatos';
  const content = existingContent + '\n\n# Tres\nEjemplos';
  const result = await editor(content)({existingContent,instructions:'Agrega 1 diapositiva'});
  assert.equal((await result.json()).artifact.content,content);
  for (const broken of ['',existingContent,'# Uno\nFalta la otra']) {
    const rejected = await editor(broken)({existingContent});
    assert.equal(rejected.status,422);
    assert.equal((await rejected.json()).artifact,undefined);
  }
});

test('los cambios de archivos largos usan la última versión completa y rechazan coincidencias ambiguas', async () => {
  const existingContent = '# Inicio\n' + 'Línea de prueba\n'.repeat(1200) + 'Última sección';
  let prompt;
  const edit = editor(JSON.stringify({changes:[{find:'Última sección',replace:'Final actualizado'}]}), messages => { prompt = messages.at(-1).content; });
  const response = await edit({kind:'docx',existingContent});
  assert.ok(prompt.includes(existingContent));
  assert.equal((await response.json()).artifact.content,existingContent.replace('Última sección','Final actualizado'));
  const invalid = editor(JSON.stringify({changes:[{find:'prueba',replace:'otro'}]}));
  assert.equal((await invalid({kind:'docx', existingContent})).status,422);
});
