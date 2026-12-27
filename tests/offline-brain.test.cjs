const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');
const source = readFileSync(resolve(__dirname, '../lib/offline-brain.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
} });
const brain = {};
compileFunction(outputText, ['exports', 'fetch'])(brain, () => assert.fail('No debe acceder a la red'));
const ask = content => brain.buildOfflineReply([
  { role: 'assistant', content: 'Texto anterior. Debe ignorarse si hay contenido nuevo.' },
  { role: 'user', content },
]);

test('Saluda y calcula con acentos, precedencia y decimales', () => {
  assert.match(ask('¡Hola, Yosseling!'), /Yosseling/);
  assert.match(ask('Hola, ¿cuánto es 3,5 más 2 por 4?'), /11,5/);
  assert.match(ask('Calcula el 25 por ciento de 160'), /\*\*40\*\*/);
  assert.match(ask('Suma 7 y 3'), /\*\*10\*\*/);
  assert.doesNotMatch(ask('(2+3'), /resultado es/);
  assert.doesNotMatch(ask('Calcula 8 entre 0'), /resultado es/);
});

test('Resume el texto del usuario y de los dos formatos de adjunto', () => {
  for (const prefix of ['Resume: ', 'Resume el documento\n[Archivo: acta.txt]\n', 'Resume\n[Archivo adjunto: acta.txt]\n']) {
    const answer = ask(prefix + 'La reunión es a las once. Llevar café.');
    assert.match(answer, /Llevar café/);
    assert.doesNotMatch(answer, /Texto anterior|acta.txt/);
  }
  assert.match(ask('Resume lo anterior'), /Texto anterior/);
});

test('Convierte unidades compatibles', () => {
  assert.match(ask('Convierte 2,5 kilómetros a metros'), /2500 metros/);
  assert.match(ask('32 °F a °C'), /\*\*0 c/);
  assert.match(ask('5 kg a litros'), /No puedo convertir/);
});

test('Suma gastos y reparte sin perder céntimos', () => {
  assert.match(ask('Gastos: café 3,50 + comida 12 entre 2 personas'), /7,75/);
  assert.match(ask('Divide la cuenta de 10 entre 3'), /3,34.*3,33/);
  assert.match(ask('Gastos: €2 + $1'), /misma moneda/);
});

test('Sin red no confirma envíos ni exportaciones', () => {
  assert.match(ask('Envía un correo a Laura'), /No he enviado/);
  assert.match(ask('Hazme una presentación'), /no puedo crear/);
});
