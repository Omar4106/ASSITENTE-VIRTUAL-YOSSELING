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
- **Privacidad Local:** El perfil de usuario, recuerdos e historial se almacenan exclusivamente en `localStorage` / `IndexedDB` sin bases de datos externas.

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

# Exponer el servidor de desarrollo en la red local (puerto 3002)
npm run dev:host
```

### Generación de imágenes

Para habilitar los motores adicionales, crea `.env.local` en la raíz y configura las claves solo ahí para desarrollo; en producción, usa el almacén de variables secretas del despliegue. No uses prefijos `NEXT_PUBLIC_` ni incluyas claves en el código:

```env
HF_TOKEN=tu_token_de_huggingface
FAL_KEY=tu_clave_de_fal
```

El motor rápido usa Fal.ai FLUX Schnell; el motor de mayor detalle usa Hugging Face FLUX Dev. Cada ruta devuelve un error explícito si su clave no está configurada.

### Edición de imágenes y generación de audio/video

Las herramientas del compositor admiten transformar una imagen adjunta (o una foto tomada desde el móvil), generar una pista de audio de hasta 20 segundos y crear clips de video de corta duración con texto o una imagen de referencia. Estas rutas usan Fal.ai en el servidor; requieren `FAL_KEY` (o `FAL_API_KEY`; también se admite `AI_HORDE_API_KEY` como alias de compatibilidad) y las peticiones están limitadas por IP. Las imágenes de referencia aceptadas son PNG, JPEG o WebP de hasta 8 MB.

La generación de audio admite una letra opcional: el modelo intentará cantarla cuando se proporcione; sin letra puede producir una pista instrumental. Los resultados se muestran con reproductores de audio/video en el historial del chat. Las llamadas a video consumen recursos del proveedor y pueden tardar más que una generación de imagen.

### Conectores (Ajustes → Conectores)

Yosseling puede ejecutar acciones reales en servicios externos desde el chat:

- **Gmail / Correo:** envía correos por SMTP con contraseña de aplicación o por la API de Gmail con token OAuth; con token OAuth también lista los correos recientes.
- **GitHub:** lista y lee archivos, crea o edita archivos con commit y gestiona issues (listar/crear).
- **Supabase:** consulta, inserta y actualiza filas de tablas mediante la API REST. Si el proyecto define `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`, el panel rellena estos datos automáticamente.
- **Slack y Discord:** envían mensajes a canales mediante webhooks oficiales.
- **Ollama local:** chatea y lista modelos en un Ollama local (`http://127.0.0.1:11434`). En modo `CONNECTOR_HUB_MODE=hybrid`, si el endpoint local no responde o estás en Vercel (`VERCEL=1`), usa automáticamente `GROQ_API_KEY` como respaldo. Configura `DEFAULT_OLLAMA_URL` y `DEFAULT_OLLAMA_MODEL` para personalizar. En Vercel, conmutará silenciosamente al modo nube si Ollama no está disponible.
- **Personalizados (REST / Webhook / MCP):** se crean desde el modal **Agregar conector personalizado** con autenticación Bearer, API key, Basic, cabeceras propias o secreto de webhook. Las acciones son test, ejecutar petición HTTP/JSON-RPC y, en webhooks, recibir eventos.

### Usar Yosseling sin cuenta

El chat, agente, voz, cámara, búsqueda, multimedia y documentos admiten invitados. Para que el acceso sea público, deja vacía la lista opcional `YOSSELING_ALLOWED_USER_IDS`. Las solicitudes de invitados consumen cuota de los proveedores configurados en el servidor. El límite básico se aplica por IP y por instancia. Configura también un presupuesto en la pasarela y límites de tráfico en Vercel.

Para conectar cuentas, compartir o coeditar, activa **Allow anonymous sign-ins** en [Supabase Auth](https://supabase.com/docs/guides/auth/auth-anonymous). El navegador solicita una identidad temporal al usar una de esas funciones, sin pedir correo ni contraseña. Revisa las políticas de las tablas porque Supabase asigna el rol `authenticated` a los invitados. Configura las migraciones de proyectos y conectores, incluida `20261227010000_restrict_connector_storage.sql`, y las variables de servidor de `.env.example`.

Las credenciales de cada conector se guardan cifradas en el servidor y separadas por usuario. Gmail y GitHub solicitan sus propios permisos. En un dispositivo compartido, desvincula los servicios externos antes de dejar el navegador a otra persona. Al borrar cookies se puede perder el acceso a ese espacio anónimo.

**Chat con herramientas:** si el modelo responde con el JSON interno `{"tool","action","args","needs_confirmation"}`, el servidor ejecuta la acción con las credenciales del espacio privado actual, reinyecta el resultado `[TOOL_RESULT]` al modelo y responde con el bloque final `✅ **<Conector> · <Acción>** — <resumen>`. Las acciones destructivas o de alto impacto piden confirmación (`⚠️ **Confirmación requerida — ...**`).

**Endpoints:**
- `POST /api/connectors/execute` — ejecución server-side con rate-limit y auditoría.
- `GET/POST/PATCH/DELETE /api/connectors` — CRUD de conectores cifrados del usuario autenticado (admite identidad anónima).
- `GET /api/connectors/callback/:provider` — callback OAuth dinámico (`gmail`, `github`) basado en `getBaseUrl(req)`, o receptor de webhooks personalizados.
- `GET /api/health/connectors` — entorno detectado (`local`, `ngrok`, `vercel`), `baseUrl` activa y estado de cada conector.

**Variables de entorno necesarias** (ver `.env.example`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`, `GROQ_API_KEY`, `FREELLMAPI_BASE_URL`, `FREELLMAPI_KEY` y, opcionalmente, `PUBLIC_APP_URL`, `CONNECTOR_HUB_MODE`, `DEFAULT_SUPABASE_URL`, `DEFAULT_SUPABASE_KEY`, `DEFAULT_SLACK_WEBHOOK`, `DEFAULT_DISCORD_WEBHOOK`, `DEFAULT_OLLAMA_URL`, `DEFAULT_OLLAMA_MODEL`, `GOOGLE_CLIENT_ID/SECRET` y `GITHUB_CLIENT_ID/SECRET`. Aplica la migración `supabase/migrations/20261222000000_create_user_connectors.sql` antes de usar el almacenamiento cifrado. Para OAuth de Gmail/GitHub, registra como redirect URI `<tu-url-pública>/api/connectors/callback/<provider>`.

### Workspace en la nube, GitHub y coedición

- Los artefactos del Canvas se abren automáticamente solo cuando el prompt solicita crear o modificar explícitamente un documento, archivo, gráfica, código o app.
- El Canvas ofrece vistas **Live Preview** y **Code / Edit**, un explorador jerárquico y pestañas por archivo. El chat se puede colapsar y **Full IDE Mode** expande el Workspace a pantalla completa.
- Los archivos del VFS, las plantillas y los archivos importados se guardan automáticamente en IndexedDB local. Las respuestas con bloques de código para artefactos se muestran como un resumen en el chat mientras sus archivos se guardan en el Workspace.
- **Compartir** guarda el artefacto en Supabase y crea una URL pública de solo lectura. **Coeditar** crea un enlace de invitación distinto, secreto y válido solo para usuarios autenticados; trata ese enlace como una contraseña.
- Al iniciar un proyecto nuevo desde el chat, el VFS activo se limpia antes de generar sus archivos; las solicitudes de modificación conservan el proyecto actual.
- **Publicar / Compartir** guarda una página HTML junto con sus hojas CSS y scripts JS enlazados en Supabase y crea una URL pública de solo lectura. Publicar requiere iniciar sesión y aplicar las migraciones indicadas; el enlace sí puede abrirse sin iniciar sesión. El publicador estático rechaza scripts JavaScript con imports de módulos que no puede empaquetar. **Coeditar** crea un enlace de invitación distinto, secreto y válido solo para usuarios autenticados; trata ese enlace como una contraseña.
- Antes de usar estas funciones, aplica las migraciones de `supabase/migrations/` en el proyecto Supabase configurado. No se requiere una clave `service_role` en el navegador.
- Para importar repositorios privados y hacer push, habilita GitHub como proveedor de identidad en Supabase y configura un OAuth App con el callback `https://<project-ref>.supabase.co/auth/v1/callback`. La app solicita el scope `repo`; cada push requiere que el usuario confirme un mensaje de commit. No se guardan tokens GitHub fuera de la sesión de autenticación.
- La importación de GitHub limita el tamaño y cantidad de archivos y omite rutas de secretos conocidas. Los archivos importados se incluyen en el contexto de la IA con un límite para evitar exceder el contexto del modelo.
- Los proyectos Node.js solo se instalan/ejecutan en WebContainers tras marcar el consentimiento por proyecto. Los scripts de dependencias son código de terceros y deben revisarse antes de ejecutarlos.
- WebContainers requieren HTTPS en producción y aislamiento cross-origin (`COOP: same-origin`, `COEP: credentialless`). La configuración de Next.js habilita estos encabezados y permite los iframes aislados. Para el entorno local usa `http://localhost:3002`; el enlace público usa el host actual y será una URL local hasta que Vercel tenga un dominio configurado.
- Para abrir el servidor de desarrollo desde otro dispositivo de la misma red, ejecuta `npm run dev:host` y visita `http://<IP-local-del-equipo>:3002`. El router/firewall debe permitir conexiones entrantes. El enlace funciona solo dentro de esa red; para compartir públicamente se necesita un dominio o un túnel HTTPS. Usa `npm run start:host` para exponer un build de producción.
- Las respuestas de código se sincronizan como archivos del VFS; el Workspace puede exportar el proyecto completo como ZIP. Las exportaciones Word, Excel y PowerPoint crean archivos DOCX, XLSX y PPTX reales.
- Las solicitudes de creación de aplicaciones, páginas, documentos y archivos de ofimática abren automáticamente el Workspace dividido. HTML, CSS y JavaScript se guardan por separado y los estilos/scripts del VFS se enlazan en la previsualización aislada. DOCX, XLSX y PPTX generados se guardan como entregables descargables en el explorador.

## 📱 Aplicación Android con Capacitor

El proyecto Android usa Capacitor y abre la versión desplegada en Vercel dentro de una WebView nativa sin barra de navegador. La app requiere conexión para las funciones respaldadas por las rutas API de Next.js; el Service Worker puede conservar recursos visitados, pero no convierte las APIs remotas en funciones offline.

Requisitos: Android Studio con Android SDK y un JDK compatible con la versión de Gradle del proyecto.

```bash
# Añadir la plataforma Android (solo la primera vez)
npx cap add android

# Sincronizar configuración y assets web
npx cap sync android

# Abrir el proyecto en Android Studio
npx cap open android
```

En Android Studio, espera la sincronización de Gradle y usa **Build > Build Bundle(s) / APK(s) > Build APK(s)**. El APK de depuración se genera en `android/app/build/outputs/apk/debug/`.
