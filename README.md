<div align="center">

# 🌌 Yosseling — Tu Asistente Virtual Inteligente

**PWA de Inteligencia Artificial Conversacional, Autónoma y Proactiva**

[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://assitente-virtual-yosseling.vercel.app/)
[![License](https://img.shields.io/badge/License-MIT-blue.style=for-the-badge)](LICENSE)
[![Next.js](https://img.shields.io/badge/Framework-Next.js-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/Language-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[🌐 Probar Yosseling en Vivo](https://assitente-virtual-yosseling.vercel.app/)

---

</div>

## 📌 Descripción

**Yosseling** es una plataforma de asistencia virtual de última generación diseñada para ofrecer una experiencia conversacional fluida, veloz y completamente adaptada al usuario. Combina el poder de la nube con capacidades **offline de ejecución local**, privacidad absoluta guardada en el dispositivo y herramientas avanzadas para análisis de archivos, generación de imágenes y optimización de sistemas.

---

## ✨ Características Principales

### 🚀 Selección Inteligente y Modo Ultra Rápido
- **Modo Automático:** Yosseling analiza el contexto de tu consulta y selecciona internamente la mejor IA en la nube sin complicaciones.
- **Modo Ultra Rápido (Groq):** Respuestas instantáneas impulsadas por la infraestructura de baja latencia de Groq (`llama-3.3`).

### ⚡ Modo Local Conversacional (Offline)
- **Onboarding por Voz/Texto:** Pregunta *"¿puedes responder sin internet?"* y Yosseling detectará la intención, solicitando tu confirmación para descargar e instalar un motor local súper ligero (vía WebGPU / Ollama).
- **Auto-Fallback:** Transición transparente entre la nube y el modo offline cuando se pierde la conexión a internet.

### 🎨 Generación e Inspección Multimodal
- **Generación de Imágenes:** Enrutamiento automático hacia modelos de generación visual (FLUX.1-schnell / SDXL / DALL-E) directamente desde el chat.
- **Multilector de Archivos:** Análisis y extracción inteligente de texto desde `.pdf`, `.docx`, `.pptx`, `.txt`, imágenes (`.png`, `.jpg`), y lectura de metadatos/cadenas en binarios y ejecutables (`.exe`).

### 🛠️ Motor de Optimización de Dispositivos (Scripts)
- Detección de intenciones sobre lentitud o problemas en PC/Celular.
- Generación y exportación de scripts ejecutables seguros (`.ps1`, `.bat`, `.sh` para Windows/Linux y comandos `ADB` para Android) para limpiar caché, desinstalar bloatware y acelerar el sistema.

### 🛡️ Seguridad Avanzada (Hardening & Privacy)
- **Anti-XSS & Sanitización:** Filtrado de entradas y renderizado seguro de código estático.
- **Aislamiento de C/C++:** Procesamiento de binarios y scripts en entornos sandbox sin ejecución directa en servidor.
- **Prompt Injection Defense:** Protección de variables de entorno, claves de API y reglas de comportamiento interno.
- **Privacidad Local:** Los recuerdos y chats se almacenan en el navegador. Al iniciar sesión se sincronizan datos del perfil con Supabase. El modo nube puede enviar historial y recuerdos seleccionados al proveedor.

---

## 🎨 Estilo Visual: Cosmic Glassmorphism

Un diseño estético minimalista y futurista con:
- Fondos inspirados en nebulosas y constelaciones digitales.
- Transparencias y efectos de vidrio esmerilado (*Frosted Glass*).
- Interfaz adaptable y responsive para móviles (PWA) y computadoras de escritorio.

---

## 🛠️ Tecnologías Utilizadas

- **Core:** Next.js, React, TypeScript, Tailwind CSS.
- **IA Cloud:** Groq, OpenAI, Gemini, OpenRouter, Cerebras, HuggingFace, fal.ai.
- **IA Local:** WebGPU / Ollama Integration.
- **Seguridad:** DOMPurify, Content Security Policy (CSP), Rate Limiting.
- **Despliegue:** Vercel.

---

## 🚀 Instalación y Desarrollo Local

Si deseas clonar y ejecutar este proyecto localmente:

```bash
# Clonar e instalar dependencias
git clone https://github.com/Omar4106/ASSITENTE-VIRTUAL-YOSSELING.git
cd ASSITENTE-VIRTUAL-YOSSELING
npm install

# Iniciar el servidor de desarrollo
npm run dev
```

### Generación de imágenes

Para habilitar los motores adicionales, crea `.env.local` en la raíz y configura las claves solo ahí para desarrollo; en producción, usa el almacén de variables secretas del despliegue. No uses prefijos `NEXT_PUBLIC_` ni incluyas claves en el código:

```env
HF_TOKEN=tu_token_de_huggingface
FAL_KEY=tu_clave_de_fal
```

El motor rápido usa Fal.ai FLUX Schnell; el motor de mayor detalle usa Hugging Face FLUX Dev. Cada ruta devuelve un error explícito si su clave no está configurada.

### Edición de imágenes y generación de audio/video

En el selector del chat, **En tu equipo · Gratis** crea paisajes ilustrados PNG de 2560 × 1440, clips de 6 segundos en 1080p con partículas y ambientes estéreo WAV de 15 segundos a 48 kHz. Trabaja en el navegador sin marcas de agua. Los vídeos requieren un navegador con MediaRecorder y admiten una foto de fondo. **IA en la nube** mantiene los proveedores externos, con sus propias cuotas y condiciones. La transformación de imágenes, la generación de música y el vídeo generativo en la nube utilizan Fal.ai.

### Planes, rutinas y descargas

El botón **Tareas** situado encima del cuadro de mensaje abre tres vistas.

- **Planes** muestra los últimos 25 planes de este perfil. Activa el modo Agente y prueba «Revisa mis correos, consulta mi agenda y crea un PDF». Las instrucciones independientes se procesan en orden. Si una falla, las siguientes pueden continuar. Una acción que requiere confirmación espera a que revises los datos en el chat. Si recargas, las autorizaciones pendientes se invalidan. Retoma los pasos pendientes desde el historial y revisa cualquier acción que pudiera haber llegado al proveedor.
- **Rutinas** permite elegir una ejecución, cada día o cada 15 minutos. Puedes escribir «Recuérdame mañana a las 08:30 revisar el informe». Los horarios son locales. El resumen incluye pendientes de Mi día, hasta 8 correos sin leer y hasta 20 eventos restantes de hoy. Los avisos de Gmail comprueban hasta 10 mensajes importantes sin leer. Las propuestas de respuesta son borradores locales. El índice de documentos agrupa los archivos de Workspace sin moverlos. Los avisos del sistema se activan por separado.
- **Descargas** muestra el estado de cada enlace. Pega la lista para elegir el formato o escribe «Descarga estos enlaces» seguido de los enlaces autorizados. El procesamiento elimina duplicados, espera al menos 2,15 segundos entre solicitudes y respeta Retry-After. Hay hasta tres reintentos automáticos ante errores temporales. Si YouTube exige acceso, se muestra un enlace oficial. Recibido indica que el navegador obtuvo y pudo abrir el archivo. El guardado en disco depende del navegador.

Los planes, las rutinas, su último resultado y la cola se conservan en el almacenamiento local por perfil. Las rutinas y transferencias continúan en segundo plano mientras el navegador permita trabajar. Si se cierra o suspende la aplicación, vuelven a comprobarse al abrirla. El agente espera que retomes explícitamente un plan interrumpido. No hay un servicio de ejecución remota con el navegador cerrado.

En **Ajustes → Memoria** se controla el uso de recuerdos y la detección automática de preferencias en mensajes breves. Con la memoria habilitada puedes dar una instrucción explícita como «Recuerda que prefiero informes breves». Las propuestas y entradas se pueden revisar, editar y eliminar en **Memoria**.

El modo automático usa el catálogo de la pasarela configurada. Opcionalmente, configura `FREELLMAPI_CODE_MODEL`, `FREELLMAPI_LONG_MODEL` y `FREELLMAPI_RESEARCH_MODEL` para especializar programación, documentos y búsquedas. Sin especialistas se conserva el modelo general. La disponibilidad, cuotas y costes dependen del proveedor. El modo local no requiere esos modelos.

Para comprobar el proyecto usa `npm test`, `npm run typecheck`, `npm run lint` y `npm run build`. Con la compilación levantada en 127.0.0.1 puedes ejecutar `npm run test:browser` y `node tests/agent-browser.cjs`. Las pruebas usan el puerto 3247 por defecto y admiten `YOSSELING_TEST_PORT`. Los casos del agente usan respuestas simuladas, 91 identificadores ficticios y audio de prueba generado localmente.

El chat y el lector de CV aceptan archivos de hasta 50 MB. El chat usa extractos de hasta 24.000 caracteres por documento. Las imágenes de más de 3 MB se optimizan antes de usarlas como referencia. Las descargas de YouTube requieren que la plataforma ofrezca un medio accesible. Si exige verificación, abre el enlace oficial. El inicio de sesión de Google no transfiere cookies a YouTube.

La generación de audio admite una letra opcional: el modelo intentará cantarla cuando se proporcione; sin letra puede producir una pista instrumental. Los resultados se muestran con reproductores de audio/video en el historial del chat. Las llamadas a video consumen recursos del proveedor y pueden tardar más que una generación de imagen.

### Conectores (Ajustes → Conectores)

Yosseling puede ejecutar acciones reales en servicios externos desde el chat:

- **Gmail** permite buscar mensajes, leerlos, analizarlos, marcarlos como leídos y enviarlos. Se mantiene la alternativa SMTP para el envío.
- **Google Calendar** permite consultar, crear y editar eventos en el calendario principal. Prueba «Muestra mi calendario de mañana», «Crea un evento "Reunión" mañana de 10:00 a 11:00» o «Edita el evento abc123 "Nuevo título"». Los cambios y envíos muestran una vista previa para confirmar.
- **GitHub:** lista y lee archivos, crea o edita archivos con commit y gestiona issues (listar/crear).
- **Supabase:** consulta, inserta y actualiza filas de tablas mediante la API REST. Si el proyecto define `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`, el panel rellena estos datos automáticamente.
- **Slack y Discord:** envían mensajes a canales mediante webhooks oficiales.
- **Ollama local:** chatea y lista modelos en un Ollama local (`http://127.0.0.1:11434`). En modo `CONNECTOR_HUB_MODE=hybrid`, si el endpoint local no responde o estás en Vercel (`VERCEL=1`), usa automáticamente `GROQ_API_KEY` como respaldo. Configura `DEFAULT_OLLAMA_URL` y `DEFAULT_OLLAMA_MODEL` para personalizar. En Vercel, conmutará silenciosamente al modo nube si Ollama no está disponible.
- **Personalizados (REST / Webhook / MCP):** se crean desde el modal **Agregar conector personalizado** con autenticación Bearer, API key, Basic, cabeceras propias o secreto de webhook. Las acciones son test, ejecutar petición HTTP/JSON-RPC y, en webhooks, recibir eventos.

### Usar Yosseling sin cuenta

El chat, agente, voz, cámara, búsqueda, multimedia y documentos admiten invitados. Para que el acceso sea público, deja vacía la lista opcional `YOSSELING_ALLOWED_USER_IDS`. Las solicitudes de invitados consumen cuota de los proveedores configurados en el servidor. El límite básico se aplica por IP y por instancia. Configura también un presupuesto en la pasarela y límites de tráfico en Vercel.

Para conectar cuentas, compartir o coeditar, activa **Allow anonymous sign-ins** en [Supabase Auth](https://supabase.com/docs/guides/auth/auth-anonymous). El navegador solicita una identidad temporal al usar una de esas funciones, sin pedir correo ni contraseña. Revisa las políticas de las tablas porque Supabase asigna el rol `authenticated` a los invitados. Configura las migraciones de proyectos y conectores, incluida `20261227010000_restrict_connector_storage.sql`, y las variables de servidor de `.env.example`.

Las credenciales de cada conector se guardan cifradas en el servidor y separadas por usuario. Gmail y Calendar comparten el consentimiento de Google al iniciar sesión. GitHub conserva su flujo propio. En un dispositivo compartido, desvincula los servicios externos antes de dejar el navegador a otra persona. Al borrar cookies se puede perder el acceso a ese espacio anónimo.

**Chat con herramientas:** si el modelo responde con el JSON interno `{"tool","action","args","needs_confirmation"}`, el servidor ejecuta la acción con las credenciales del espacio privado actual, reinyecta el resultado `[TOOL_RESULT]` al modelo y responde con el bloque final `✅ **<Conector> · <Acción>** — <resumen>`. Las acciones destructivas o de alto impacto piden confirmación (`⚠️ **Confirmación requerida — ...**`).

**Endpoints:**
- `POST /api/connectors/execute` — ejecución server-side con rate-limit y auditoría.
- `GET/POST/PATCH/DELETE /api/connectors` — CRUD de conectores cifrados del usuario autenticado (admite identidad anónima).
- `GET /api/connectors/callback/:provider` — callback OAuth dinámico (`gmail`, `github`) basado en `getBaseUrl(req)`, o receptor de webhooks personalizados.
- `GET /api/health/connectors` — entorno detectado (`local`, `ngrok`, `vercel`), `baseUrl` activa y estado de cada conector.

### Conexión automática con Google

1. Configura Google en Supabase Auth y utiliza el mismo cliente web en el servidor mediante `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. También se reconocen los nombres `GOOGLE_OAUTH_CLIENT_*`. El servidor necesita `SUPABASE_SERVICE_ROLE_KEY` y una `ENCRYPTION_KEY` privada y estable de 32 bytes, idéntica entre instancias. Guarda una copia segura. Si se pierde, las conexiones guardadas no se pueden descifrar.
2. Habilita Gmail API y Google Calendar API. En Google Auth Platform configura `openid email profile`, `gmail.modify`, `gmail.send` y `calendar` y la URI de retorno del proveedor de Supabase `https://<proyecto>.supabase.co/auth/v1/callback`. En Supabase conserva el retorno de la app a `/auth/callback` y el nativo `yosseling://auth/callback`. Solo la vinculación manual independiente usa `/api/connectors/callback/gmail`.
3. Aplica en orden las migraciones de conectores de diciembre de 2026, incluida `20261225120000_create_secure_tokens_table.sql`. Cada inicio de sesión Google solicita consentimiento para acceso sin conexión. El servidor comprueba los permisos concedidos y renueva al usar cada herramienta. Si Google revoca el acceso, Ajustes muestra **Revisar permisos**. Durante las pruebas externas añade los usuarios de prueba y ten en cuenta que Google limita la renovación a siete días. Para distribución pública revisa la verificación de scopes restringidos de Gmail.
4. Las herramientas del chat pueden enviar el contenido solicitado, incluidos correos y eventos, al proveedor del modelo configurado. Comprueba su política de datos antes de usar cuentas reales.

### Workspace en la nube, GitHub y coedición

- Los artefactos del Canvas se abren automáticamente solo cuando el prompt solicita crear o modificar explícitamente un documento, archivo, gráfica, código o app.
- El Canvas ofrece vistas **Live Preview** y **Code / Edit**, un explorador jerárquico y pestañas por archivo. El chat se puede colapsar y **Full IDE Mode** expande el Workspace a pantalla completa.
- Los archivos del VFS, las plantillas y los archivos importados se guardan automáticamente en IndexedDB local. Las respuestas con bloques de código para artefactos se muestran como un resumen en el chat mientras sus archivos se guardan en el Workspace.
- **Compartir** guarda el artefacto en Supabase y crea una URL pública de solo lectura. **Coeditar** crea un enlace de invitación distinto, secreto y válido solo para usuarios autenticados; trata ese enlace como una contraseña.
- Antes de usar estas funciones, aplica las migraciones de `supabase/migrations/` en el proyecto Supabase configurado. No se requiere una clave `service_role` en el navegador.
- Para importar repositorios privados y hacer push, habilita GitHub como proveedor de identidad en Supabase y configura un OAuth App con el callback `https://<project-ref>.supabase.co/auth/v1/callback`. La app solicita el scope `repo`; cada push requiere que el usuario confirme un mensaje de commit. No se guardan tokens GitHub fuera de la sesión de autenticación.
- La importación de GitHub limita el tamaño y cantidad de archivos y omite rutas de secretos conocidas. Los archivos importados se incluyen en el contexto de la IA con un límite para evitar exceder el contexto del modelo.
- Los proyectos Node.js solo se instalan/ejecutan en WebContainers tras marcar el consentimiento por proyecto. Los scripts de dependencias son código de terceros y deben revisarse antes de ejecutarlos.
- WebContainers requieren HTTPS en producción y aislamiento cross-origin (`COOP: same-origin`, `COEP: credentialless`). La configuración de Next.js habilita estos encabezados y permite los iframes aislados. Para el entorno local usa `http://localhost:3002`; el enlace público usa el host actual y será una URL local hasta que Vercel tenga un dominio configurado.

### Edición en Canvas

Abre **Canvas** y elige una plantilla o importa un archivo. En **Vista previa**, pulsa **Editar en vivo** para escribir junto al resultado. El botón **Ver fuente** permite alternar entre el código y los campos reconocidos en webs y presentaciones. En páginas HTML, **Móvil** simula un ancho de 390 px. Los estilos de un sitio importado pueden tener prioridad sobre algunos ajustes del tema.

- **Diseño** guarda el tema en el archivo local. Las diapositivas y el HTML también tienen transiciones. Los PDF, DOCX y XLSX son estáticos. Las transiciones de PowerPoint requieren un visor compatible.
- **Editar celdas** permite agregar hojas, filas, columnas y visualizar el primer importe por fila. Se admiten SUMA, PROMEDIO, MIN y MAX con un rango vertical de una columna de A a Z. El gráfico de vista previa no se incrusta en Excel. La importación admite hasta 150 000 celdas y 256 columnas. Los libros se reconstruyen a partir de los datos. Guarda el original si contiene macros, formato avanzado o fórmulas no compatibles.
- **PDF y fotos** abre un editor local de capas. También puedes pulsar **Editar** antes de enviar un adjunto compatible. Se puede añadir texto, dibujar, resaltar y colocar rectángulos. **Adjuntar al chat** prepara una copia, sin enviarla. El texto original de un PDF sigue siendo recuperable aunque lo cubras. Usa **Editar texto en una copia** para extraer texto sin conservar el diseño. No incluye OCR. Al exportar se integran las capas editadas. Conserva el proyecto local para volver a editarlo.
- Las fotos admiten ajustes de color, giro y recorte central. Los dibujos permanecen sobre el lienzo. La exportación PNG limita el lado largo a 4096 píxeles.
- Las sesiones compartidas sincronizan el contenido de texto mediante Yjs. El diseño del visor, las capas de fotos y las anotaciones de PDF son locales. Si la conexión se pierde, vuelve a abrir la misma invitación con el mismo perfil y dispositivo para recuperar cambios pendientes. Espera a que aparezca **Sincronizado** antes de borrar datos del navegador.

En **Memoria** puedes excluir los recuerdos y el perfil adaptativo de las consultas a la nube, reservar un recuerdo para el motor local o vincularlo a un archivo. El historial reciente y los archivos que adjuntes siguen formando parte del mensaje. El contexto de conversación se selecciona con un presupuesto de caracteres y relevancia léxica.

## 📱 Aplicación Android con Capacitor

El proyecto Android usa Capacitor y abre la versión desplegada en Vercel dentro de una WebView nativa sin barra de navegador. La app requiere conexión para las funciones respaldadas por las rutas API de Next.js; el Service Worker puede conservar recursos visitados, pero no convierte las APIs remotas en funciones offline.

Usa Android Studio, Android SDK y JDK 21. El APK incluye un motor local independiente para cálculos, conversiones y resúmenes si falla la apertura de la web. Los cambios del sitio remoto deben desplegarse por separado.

En **Tareas**, activa los avisos del sistema para programar las 64 próximas ocurrencias de recordatorios en Android. La aplicación repone la cola al abrirse o al cambiar la programación. El sistema puede aplazar los avisos. Las rutinas que consultan correo o calendario requieren la app activa y se recuperan al volver, con hasta cinco reintentos.

```bash
# Añadir la plataforma Android (solo la primera vez)
npx cap add android

# Regenerar el motor incluido y sincronizar los plugins y recursos
npm run android:sync

# Abrir el proyecto en Android Studio
npx cap open android
```

En Android Studio, espera la sincronización de Gradle y usa **Build > Build Bundle(s) / APK(s) > Build APK(s)**. El APK de depuración se genera en `android/app/build/outputs/apk/debug/`.
