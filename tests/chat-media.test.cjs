const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const photo = { type: 'image/png', dataUrl: 'data:image/png;base64,AA==' };

function fixture({ loggedIn = true, mode = 'online', reply } = {}) {
  const calls = [], saves = [], opened = [];
  const media = load('lib/chat-media.ts', {}, {
    navigator: { onLine: true },
    fetch: async (path, options) => {
      calls.push({ path, body: JSON.parse(options.body) });
      if (reply) return reply(options.signal);
      const field = path.endsWith('audio') ? 'audioUrl' : path.endsWith('video') ? 'videoUrl' : 'imageUrl';
      return Response.json({ success: true, [field]: 'https://fixture.invalid/result' });
    },
  });
  const { useAppStore: store } = load('lib/store.ts', {
    './canvas-intent': load('lib/canvas-intent.ts',{'./visual-project':{originals:new WeakMap()}},{fetch:async()=>new Response(new Uint8Array([137,80,78,71]),{headers:{'Content-Type':'image/png'}})}),
    './canvas-creations': {openAdvancedCanvas:(...args)=>opened.push(args)},
    './chat-artifacts': load('lib/chat-artifacts.ts',{'./artifacts':{},'./response-sanitizer':{}}),
    './chat-session': load('lib/chat-session.ts'),
    zustand: require('zustand'), 'zustand/middleware': require('zustand/middleware'),
    '@/lib/artifacts': {}, '@/lib/artifact-templates': {}, '@/lib/connectors': {},
    '@/lib/illustrations': {}, '@/lib/agents': {}, '@/lib/memory': {}, '@/lib/response-sanitizer': {},
    '@/lib/ai-config': { getDefaultModel: () => ({ id: 'fixture', provider: 'auto' }) },
    '@/lib/db': { DEFAULT_SETTINGS: {}, saveChat: async chat => saves.push(chat) },
    '@/lib/routines': {}, '@/lib/media-evidence': load('lib/media-evidence.ts'), '@/lib/agent-plan': {},
    '@/lib/social-links': {}, '@/lib/download-queue': {}, '@/lib/task-panel': {}, '@/lib/task-notice': {},
    '@/lib/chat-media': media, '@/lib/yosseling-engine': { getRuntimeMode: () => mode },
  });
  if (loggedIn) store.setState({ authUser: { id: 'fixture' } });
  const last = () => saves.at(-1).messages.at(-1);
  return { store, media, calls, last, opened, send: store.getState().sendMessage };
}

test('sendMessage guarda el resultado de los seis destinos sin reenviar el resto de datos', async () => {
  const { send, calls, last, store } = fixture();
  for (const [mediaMode, imageProvider, path, field] of [
    ['image', 'auto', 'generate-image', 'imageUrl'],
    ['image', 'fal', 'generate-image-fal', 'imageUrl'],
    ['image', 'huggingface', 'generate-image-hf', 'imageUrl'],
    ['audio', 'auto', 'generate-audio', 'audioUrl'],
    ['video', 'auto', 'generate-video', 'videoUrl'],
    ['edit-image', 'auto', 'edit-image', 'imageUrl'],
  ]) {
    await send('Petición de prueba', [photo], { mediaMode, imageProvider, imageDataUrl: photo.dataUrl, lyrics: 'fixture' });
    assert.equal(calls.at(-1).path, '/api/' + path);
    const body = calls.at(-1).body;
    assert.equal(body.imageDataUrl, ['video', 'edit-image'].includes(mediaMode) ? photo.dataUrl : undefined);
    assert.equal(body.lyrics, mediaMode === 'audio' ? 'fixture' : undefined);
    assert.equal(last()[field], 'https://fixture.invalid/result');
    assert.equal(last().isMediaGenerating, false);
    assert.equal(store.getState().isStreaming, false);
  }
});

test('las preguntas y documentos no activan la generación o el envío de fotos', () => {
  const { media: { planChatMedia } } = fixture();
  for (const prompt of ['¿Cómo hacer un vídeo?', 'Explica esta imagen', 'Crea una presentación con imágenes',
    'Convierte la foto a texto', 'No generes una imagen', 'Edita un documento sobre vídeo']) {
    assert.equal(planChatMedia(prompt, [photo]), null);
  }
  assert.equal(planChatMedia('Genera un vídeo de una playa', [photo]).imageDataUrl, undefined);
  assert.equal(planChatMedia('Anima esta imagen', [photo]).imageDataUrl, photo.dataUrl);
});

test('los invitados pueden generar contenido sin iniciar sesión', async () => {
  const { send, calls, last } = fixture({ loggedIn: false });
  await send('Edita esta foto', [photo]);
  assert.equal(calls[0].path, '/api/edit-image');
  assert.equal(last().imageUrl, 'https://fixture.invalid/result');
});

test('el modo local evita subir fotos tanto con cuenta como sin ella', async () => {
  for (const loggedIn of [true, false]) {
    const { send, calls, last } = fixture({ loggedIn, mode: 'local' });
    await send('Edita esta foto', [photo]);
    assert.deepEqual(calls, []);
    assert.equal(last().isStreaming, false);
    assert.match(last().content, /conexión/);
  }
});

test('un enlace de proveedor inseguro no se coloca en el chat', async () => {
  const { send, last } = fixture({ reply: async () => Response.json({ success: true, imageUrl: 'http://fixture.invalid' }) });
  await send('Crea una imagen de prueba');
  assert.equal(last().imageUrl, undefined);
  assert.match(last().content, /enlace seguro/);
});

test('detener la generación evita guardar una respuesta tardía', async () => {
  const { send, last, store } = fixture({ reply: async () => {
    store.getState().stopStreaming();
    return Response.json({ success: true, imageUrl: 'https://fixture.invalid' });
  } });
  await send('Crea una imagen de prueba');
  assert.equal(last().imageUrl, undefined);
  assert.match(last().content, /detenida/);
});


test('avatar desde descripcion: invitado recibe referencia y se abre Canvas sin editar documentos', async()=>{
 const {send,calls,last,opened,store}=fixture({loggedIn:false,reply:async()=>Response.json({success:true,imageUrl:'data:image/png;base64,iVBORw=='})});
 await send('Me ayudas a crear mi avatar o modelo 3d');
 assert.equal(calls.length,0);assert.match(last().content,/describe el sujeto/);
 await send('3D soy alta, cabello rizado, ropa verde y actitud feliz');
 assert.equal(calls.length,1);assert.equal(calls[0].path,'/api/generate-image');
 assert.match(calls[0].body.prompt,/cabello rizado/);assert.equal(opened.length,1);
 assert.equal(opened[0][2],2);assert.equal(opened[0][1][0].type,'image/png');
 assert.match(last().content,/volumen es aproximado/);assert.equal(store.getState().isStreaming,false);
});
test('una descripcion 3D repetida tras un error no se confunde con editar un archivo', async()=>{
 const {send,calls,last,opened}=fixture({loggedIn:false,reply:async()=>Response.json({success:true,imageUrl:'data:image/png;base64,iVBORw=='})});
 await send('3D soy alta, cabello rizado, ropa verde y actitud feliz');
 assert.equal(calls[0].path,'/api/generate-image');assert.equal(opened[0][2],2);assert.match(last().content,/Referencia generada/);
});
