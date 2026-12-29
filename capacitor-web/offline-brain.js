function normalize(value) {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}
function stripMarkdown(value) {
    return value
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/[#>*_`~]/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}
function sentenceSplit(value) {
    return stripMarkdown(value)
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim())
        .filter(Boolean);
}
const KNOWLEDGE = [
    {
        keys: ['fotosintesis'],
        title: 'Fotosíntesis',
        body: 'Las plantas, algas y algunas bacterias convierten luz solar, agua y dióxido de carbono en glucosa y oxígeno. La clorofila captura la luz dentro de los cloroplastos; el agua se separa y libera oxígeno, y la energía química obtenida alimenta a la planta y, directa o indirectamente, a casi toda la cadena alimentaria.',
    },
    {
        keys: ['agua', 'h2o'],
        title: 'El agua',
        body: 'Es una molécula formada por dos átomos de hidrógeno y uno de oxígeno. Su polaridad le permite disolver muchas sustancias, regular la temperatura y facilitar reacciones químicas. En la Tierra cubre cerca del 71 % de la superficie y es imprescindible para la vida tal como la conocemos.',
    },
    {
        keys: ['sistema solar', 'planetas'],
        title: 'El sistema solar',
        body: 'Está formado por el Sol y los cuerpos que orbitan a su alrededor: ocho planetas (Mercurio, Venus, Tierra, Marte, Júpiter, Saturno, Urano y Neptuno), planetas enanos como Plutón, satélites, asteroides y cometas. La gravedad del Sol mantiene el conjunto unido; la Tierra tarda unos 365 días en completar una órbita.',
    },
    {
        keys: ['inteligencia artificial', 'que es la ia', 'machine learning', 'aprendizaje automatico'],
        title: 'Inteligencia artificial',
        body: 'Es el conjunto de técnicas que permiten a un sistema realizar tareas asociadas a la inteligencia humana: reconocer imágenes, entender lenguaje, recomendar contenido o tomar decisiones. El aprendizaje automático aprende patrones a partir de datos; las redes neuronales modernas destacan en tareas de lenguaje y visión.',
    },
    {
        keys: ['reciclaje', 'reciclar', 'residuos'],
        title: 'Reciclaje',
        body: 'Consiste en separar y transformar residuos para reutilizar sus materiales. Las claves son reducir el consumo, reutilizar lo posible y separar papel, plástico, vidrio, metal y orgánico. Lavar los envases y evitar mezclar residuos mejora la calidad del reciclado y reduce la contaminación.',
    },
    {
        keys: ['cambio climatico', 'calentamiento global', 'efecto invernadero'],
        title: 'Cambio climático',
        body: 'Es la alteración del clima global, sobre todo por el aumento de gases de efecto invernadero (CO₂, metano, óxido nitroso) procedentes de quemar combustibles fósiles, deforestar y producir alimentos. Sus efectos incluyen olas de calor, sequías, lluvias extremas y subida del nivel del mar. Mitigar implica reducir emisiones; adaptarse implica preparar ciudades y campos.',
    },
    {
        keys: ['alimentacion saludable', 'comer sano', 'dieta equilibrada'],
        title: 'Alimentación saludable',
        body: 'Prioriza verduras, frutas, legumbres, cereales integrales, frutos secos y proteínas variadas. Reduce ultraprocesados, azúcares añadidos y sal. Bebe agua, cocina más en casa y ajusta las porciones a tu actividad. No se trata de dietas perfectas, sino de hábitos sostenibles en el tiempo.',
    },
    {
        keys: ['ejercicio', 'entrenamiento', 'hacer deporte'],
        title: 'Ejercicio físico',
        body: 'Combina fuerza, cardio y movilidad. La Organización Mundial de la Salud recomienda unos 150 minutos semanales de actividad moderada para adultos, más dos sesiones de fuerza. Empieza con sesiones cortas, calienta, progresa poco a poco y descansa; la constancia importa más que la intensidad inicial.',
    },
    {
        keys: ['sueno', 'dormir mejor', 'insomnio'],
        title: 'Sueño',
        body: 'Un adulto suele necesitar entre 7 y 9 horas. Ayuda mantener horarios regulares, evitar pantallas y cafeína por la noche, dormir en un cuarto oscuro y fresco, y hacer ejercicio durante el día. Si el insomnio dura semanas o afecta al día, conviene consultar a un profesional.',
    },
    {
        keys: ['pomodoro', 'productividad', 'procrastinar'],
        title: 'Productividad',
        body: 'Divide el trabajo en bloques de 25 minutos con 5 de descanso (técnica Pomodoro). Define una sola tarea por bloque, elimina notificaciones y anota las distracciones para retomarlas después. Al final del día revisa lo hecho y elige las tres prioridades del día siguiente.',
    },
    {
        keys: ['primeros auxilios', 'rcp', 'reanimacion'],
        title: 'Primeros auxilios básicos',
        body: 'Ante una emergencia, llama primero al número de emergencias. Si la persona no responde y no respira con normalidad, inicia compresiones en el centro del pecho a un ritmo de 100-120 por minuto si estás formado. Controla hemorragias con presión directa. No muevas a un accidentado salvo peligro inmediato. Esto es orientación general, no sustituye formación práctica.',
    },
    {
        keys: ['aprender idiomas', 'aprender ingles', 'idioma nuevo'],
        title: 'Aprender un idioma',
        body: 'Combina comprensión y producción todos los días: escucha 10 minutos, lee algo sencillo, repite en voz alta y escribe tres frases. Usa repetición espaciada para vocabulario y practica conversación real cuanto antes. La constancia diaria supera a las sesiones largas de fin de semana.',
    },
    {
        keys: ['ahorro', 'presupuesto', 'dinero'],
        title: 'Ahorro y presupuesto',
        body: 'Registra ingresos y gastos durante un mes, separa lo esencial de lo variable y fija una meta de ahorro realista. La regla 50/30/20 (50 % necesidades, 30 % deseos, 20 % ahorro) es un punto de partida. Automatiza una transferencia el día de cobro y crea un fondo de emergencia de 3 a 6 meses de gastos.',
    },
    {
        keys: ['planeta tierra', 'tierra'],
        title: 'La Tierra',
        body: 'Es el tercer planeta desde el Sol y el único con vida conocida. Tiene una atmósfera rica en nitrógeno y oxígeno, agua líquida en superficie y un campo magnético que protege de la radiación solar. Su inclinación axial de unos 23,4° produce las estaciones.',
    },
    {
        keys: ['luna'],
        title: 'La Luna',
        body: 'Es el único satélite natural de la Tierra. Su gravedad causa las mareas y estabiliza la inclinación terrestre. Tarda unos 27,3 días en orbitar la Tierra y muestra siempre la misma cara porque su rotación y traslación están sincronizadas.',
    },
];
const GREETING = /^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|hey|saludos|que tal)\b/;
const IDENTITY = /\b(?:quien eres|como te llamas|tu nombre|quien te creo|quien te hizo|por que te llamas|que eres)\b/;
const CAPABILITIES = /\b(?:que puedes hacer|en que puedes ayudar|tus funciones|para que sirves|ayuda|ayudame)\b/;
const THANKS = /\b(?:gracias|te lo agradezco|muchas gracias)\b/;
const TIME = /\b(?:que hora|hora es|dime la hora)\b/;
const DATE = /\b(?:que dia|fecha de hoy|dia es hoy|estamos a)\b/;
const SUMMARY = /\b(?:resume|resumen|sintetiza|en pocas palabras)\b/;
const MATH_HINT = /\b(?:calcula|cuanto es|cuanto da|resultado de|suma|resta|multiplica|divide)\b/;
const EMAIL = /\b(?:correo|email|e-mail|mensaje para|escribe un mensaje|redacta un mensaje)\b/;
const PLAN = /\b(?:plan de estudio|plan semanal|organiza mi semana|horario|rutina)\b/;
function formatNumber(value) {
    return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 6 }).format(value);
}
function parseExpression(raw) {
    if (raw.length > 240)
        return null;
    const source = raw
        .replace(/,/g, '.')
        .replace(/[×xX]/g, '*')
        .replace(/÷/g, '/')
        .replace(/\bpor\b/gi, '*')
        .replace(/\bmas\b/gi, '+')
        .replace(/\bmenos\b/gi, '-')
        .replace(/\bentre\b/gi, '/')
        .replace(/\bdividido\s+[*]\s*/g, '/')
        .replace(/(\d)\s+(?=\d)/g, '$1?')
        .replace(/\s+/g, '');
    if (!/[0-9]/.test(source) || !/[+\-*/]/.test(source))
        return null;
    let index = 0;
    const parseExpressionInner = () => {
        let left = parseTerm();
        if (left === null)
            return null;
        while (source[index] === '+' || source[index] === '-') {
            const operator = source[index++];
            const right = parseTerm();
            if (right === null)
                return null;
            left = operator === '+' ? left + right : left - right;
        }
        return left;
    };
    const parseTerm = () => {
        let left = parseFactor();
        if (left === null)
            return null;
        while (source[index] === '*' || source[index] === '/') {
            const operator = source[index++];
            const right = parseFactor();
            if (right === null)
                return null;
            if (operator === '/' && right === 0)
                return null;
            left = operator === '*' ? left * right : left / right;
        }
        return left;
    };
    const parseFactor = () => {
        if (source[index] === '+') {
            index++;
            return parseFactor();
        }
        if (source[index] === '-') {
            index++;
            const value = parseFactor();
            return value === null ? null : -value;
        }
        if (source[index] === '(') {
            index++;
            const value = parseExpressionInner();
            if (source[index] !== ')')
                return null;
            index++;
            return value;
        }
        const start = index;
        while (index < source.length && /[0-9.]/.test(source[index]))
            index++;
        if (start === index)
            return null;
        const value = Number(source.slice(start, index));
        return Number.isFinite(value) ? value : null;
    };
    const result = parseExpressionInner();
    return result !== null && index === source.length && Number.isFinite(result) ? result : null;
}
function mathReply(prompt) {
    const percent = prompt.match(/^(?:calcula |cuanto es )?(?:el )?(\d+(?:[.,]\d+)?)\s*(?:%|por ciento)\s*(?:de|del)\s*(\d+(?:[.,]\d+)?)$/i);
    if (percent) {
        const p = Number(percent[1].replace(',', '.'));
        const n = Number(percent[2].replace(',', '.'));
        if (Number.isFinite(p) && Number.isFinite(n)) {
            return `El **${formatNumber(p)} %** de **${formatNumber(n)}** es **${formatNumber((p / 100) * n)}**.`;
        }
    }
    if (!MATH_HINT.test(prompt) && !/^[\d(+-]/.test(prompt))
        return null;
    const expression = prompt
        .replace(/^(?:calcula(?:me)?|cuanto es|cuanto da|resultado de|suma|resta|multiplica|divide)\s*/i, '')
        .replace(/^el\s+/, '')
        .replace(/\s+y\s+/g, prompt.startsWith('resta') ? '-' : prompt.startsWith('multiplica') ? '*' : '+')
        .replace(/[?¿!¡]/g, '').trim();
    const value = parseExpression(expression || prompt);
    if (value === null)
        return null;
    return `El resultado es **${formatNumber(value)}**.`;
}
function summarize(prompt, previous) {
    const attachment = /\[Archivo(?: adjunto)?: [^\]\n]*\]\s*/i;
    const body = attachment.test(prompt)
        ? prompt.split(attachment).slice(1).join('\n')
        : prompt.replace(/^[\s\S]*?\b(?:res[uú]me(?:me|lo)?|resumen|sintetiza|en pocas palabras)\b/i, '')
            .replace(/^[ \t]*(?:(?:(?:el|este|del|de este)\s+)?(?:siguiente\s+)?(?:texto|mensaje|contenido|art[ií]culo|documento|archivo|adjunto)\b|esto\b)?[ \t]*[:\-]?\s*/i, '');
    const useHistory = !attachment.test(prompt) && (!body.trim() || /^(?:lo anterior|la conversacion|lo ultimo|lo que hablamos)[.!?]?$/.test(normalize(body)));
    const source = useHistory ? previous[previous.length - 1]?.content || '' : body;
    const sentences = sentenceSplit(source.slice(0, 48000));
    if (!sentences.length)
        return 'Pega el texto después de «Resume:» o adjunta un archivo con texto legible. Sin conexión no puedo descargar enlaces ni extraer texto de imágenes.';
    const picks = sentences.length <= 4 ? sentences : [sentences[0], sentences[1], sentences[Math.floor(sentences.length / 2)], sentences[sentences.length - 1]];
    const lines = Array.from(new Set(picks)).map(sentence => {
        const short = sentence.length <= 280 ? sentence : sentence.slice(0, 277) + '…';
        return '- ' + short.replace(/[\\[\]()<>*_!\x60]/g, '\\$&');
    });
    const heading = useHistory ? '**Resumen del mensaje anterior**' : '**Resumen del texto**';
    return heading + '\n\n' + lines.join('\n') + (source.length > 48000 ? '\n\nSolo revisé los primeros 48 000 caracteres.' : '');
}
const units = [
    [/^(?:km|kilometros?)$/, 'distancia', 1000], [/^(?:m|metros?)$/, 'distancia', 1],
    [/^(?:cm|centimetros?)$/, 'distancia', 0.01], [/^(?:mm|milimetros?)$/, 'distancia', 0.001],
    [/^(?:mi|millas?)$/, 'distancia', 1609.344], [/^(?:in|pulgadas?)$/, 'distancia', 0.0254],
    [/^(?:ft|pies?)$/, 'distancia', 0.3048], [/^(?:kg|kilos?|kilogramos?)$/, 'masa', 1000],
    [/^(?:g|gramos?)$/, 'masa', 1], [/^(?:lbs?|libras?)$/, 'masa', 453.59237],
    [/^(?:l|litros?)$/, 'volumen', 1000], [/^(?:ml|mililitros?)$/, 'volumen', 1],
    [/^(?:h|horas?)$/, 'tiempo', 3600], [/^(?:min|minutos?)$/, 'tiempo', 60],
    [/^(?:s|segundos?)$/, 'tiempo', 1], [/^(?:dias?)$/, 'tiempo', 86400],
];
function convertUnits(text) {
    const match = text.match(/^(?:(?:convierte|convertir|pasa|cuanto son|cuanto es)\s+)?(-?\d+(?:[.,]\d+)?)\s*°?([a-z]+)\s+(?:a|en)\s+°?([a-z]+)$/);
    if (!match)
        return null;
    const [, raw, from, to] = match;
    const n = Number(raw.replace(',', '.'));
    const input = units.find(([pattern]) => pattern.test(from));
    const output = units.find(([pattern]) => pattern.test(to));
    let value;
    if (input && output && input[1] === output[1])
        value = n * input[2] / output[2];
    else if (/^(c|celsius)$/.test(from) && /^(f|fahrenheit)$/.test(to))
        value = n * 1.8 + 32;
    else if (/^(f|fahrenheit)$/.test(from) && /^(c|celsius)$/.test(to))
        value = (n - 32) / 1.8;
    else
        return 'No puedo convertir esas unidades sin conexión. Prueba «2,5 km a metros» o «32 °F a °C».';
    return Number.isFinite(value) ? formatNumber(n) + ' ' + from + ' equivalen a **' + formatNumber(value) + ' ' + to + '**.' : null;
}
function expenses(text) {
    const list = text.match(/^(?:mis gastos|gastos|suma (?:mis |los )?gastos|cuenta|divide la cuenta|reparte la cuenta)\b(?=.*\d)\s*(?:de |:\s*)?(.+?)(?:\s+entre\s+(\d+)(?:\s+personas?)?)?$/);
    if (!list)
        return null;
    const people = Number(list[2] ?? 1);
    const items = list[1].split(/(?:[;+]|,\s+|\s+y\s+)/);
    let cents = 0;
    const symbols = new Set();
    const hint = 'Escribe importes en una misma moneda. Por ejemplo «Gastos: café 3,50 + comida 12 entre 2 personas».';
    if (!Number.isInteger(people) || people < 1 || people > 1000)
        return hint;
    for (const item of items) {
        const part = item.trim().match(/^(?:[a-z ]+\s+)?([$€£]?)\s*(\d{1,10})(?:[.,](\d{1,2}))?\s*([$€£]?)$/);
        if (!part)
            return hint;
        if (part[1])
            symbols.add(part[1]);
        if (part[4])
            symbols.add(part[4]);
        if (symbols.size > 1)
            return hint;
        cents += Number(part[2]) * 100 + Number((part[3] || '').padEnd(2, '0'));
    }
    const amount = (v) => (Array.from(symbols)[0] || '') + (v / 100).toFixed(2).replace('.', ',');
    const total = 'Total de gastos **' + amount(cents) + '**.';
    if (people === 1)
        return total;
    const share = Math.floor(cents / people);
    const remainder = cents % people;
    return total + (remainder
        ? ' Reparto exacto en ' + remainder + ' cuota(s) de **' + amount(share + 1) + '** y ' + (people - remainder) + ' de **' + amount(share) + '**.'
        : ' Son **' + amount(share) + '** por persona.');
}
function emailTemplate(prompt) {
    const recipient = prompt.match(/(?:para|a)\s+([A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)?)/)?.[1] ?? 'la persona';
    return `Aquí tienes una base que puedes adaptar:\n\n**Asunto:** Propuesta / consulta\n\nHola, ${recipient}:\n\nEspero que estés bien. Te escribo para comentarte brevemente el motivo de este mensaje y proponerte una idea que puede resultarnos útil a ambos.\n\nMe gustaría conocer tu opinión y, si te parece bien, agendar una breve conversación esta semana. Quedo atenta a tu respuesta.\n\nUn saludo cordial,\n[Tu nombre]\n\nPuedes decirme el motivo exacto y el tono (formal, cercano, comercial) y te lo ajusto.`;
}
function studyPlan() {
    return `**Plan semanal base**\n\n- **Lunes:** 45 min de teoría + 15 min de repaso.\n- **Martes:** 30 min de práctica guiada + 20 min de ejercicios.\n- **Miércoles:** repaso espaciado de lo aprendido (20 min) + lectura.\n- **Jueves:** 45 min de práctica autónoma.\n- **Viernes:** mini examen o proyecto corto.\n- **Sábado:** repaso ligero de errores y dudas.\n- **Domingo:** descanso o repaso opcional de 15 min.\n\nRegla clave: sesiones cortas y constantes, con una lista de dudas para resolver al día siguiente. Si me dices la materia y el tiempo disponible, lo adapto a tu horario.`;
}
function knowledgeReply(prompt) {
    const normalized = normalize(prompt);
    return KNOWLEDGE.find((entry) => entry.keys.some((key) => normalized.includes(key))) ?? null;
}
function generalGuidance(prompt) {
    const clean = prompt.replace(/^(?:como|qué|que|cómo|por que|por qué|dime|explicame|explícame)\s+/i, '').trim();
    const topic = clean.length > 140 ? `${clean.slice(0, 137)}…` : clean;
    return `Mi memoria local no tiene una ficha completa sobre «${topic}», pero puedo ayudarte a abordarlo con orden:\n\n1. **Define el objetivo:** ¿qué decisión o resultado necesitas obtener?\n2. **Reúne lo que ya sabes:** hechos, fechas, personas o restricciones que influyan.\n3. **Divide el problema:** separa causas, opciones y consecuencias.\n4. **Elige el siguiente paso más pequeño:** algo que puedas hacer hoy y revisar mañana.\n\nSi me das un poco más de contexto (para qué lo necesitas y qué has intentado), te preparo una respuesta más concreta. Cuando recuperes conexión, amplío la información con datos actualizados.`;
}
function applyCustomTone(reply, customPrompt) {
    if (!customPrompt)
        return reply;
    const raw = customPrompt.trim();
    const custom = normalize(raw);
    let result = reply;
    const nameMatch = raw.match(/\b(?:[Tt]e llamas|[Tt]u nombre es|[Ee]res|[Aa]ct[uú]a como|[Ll][aá]mate)\s+["“']?([A-ZÁÉÍÓÚÑ][\wáéíóúüñ-]+(?:\s+[A-ZÁÉÍÓÚÑ][\wáéíóúüñ-]+){0,2})/);
    if (nameMatch) {
        const name = nameMatch[1].trim();
        if (name && normalize(name) !== 'yosseling' && !/^(?:un|una|el|la|los|las|asistente|bot)\b/i.test(name)) {
            result = result.replace(/Yosseling/g, name);
        }
    }
    if (/\b(?:sin emojis|no emojis|sin emoticonos|no uses emojis)\b/.test(custom)) {
        result = result.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/[ \t]{2,}/g, ' ').trim();
    }
    if (/\b(?:sin markdown|sin formato markdown|en texto plano)\b/.test(custom)) {
        result = result
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/^[*-]\s+/gm, '• ');
    }
    if (/\b(?:breve|corto|conciso|resumido)\b/.test(custom)) {
        const paragraphs = result.split(/\n{2,}/).filter(Boolean);
        result = paragraphs.slice(0, 2).join('\n\n');
    }
    if (/\b(?:no hagas preguntas|sin preguntas|no preguntes)\b/.test(custom)) {
        result = result.replace(/(?:\s*¿[^?¿]*\?)+/g, '').trim();
    }
    const maxWordsMatch = custom.match(/\b(?:maximo|menos de|no mas de)\s+(\d{1,3})\s+palabras\b/);
    if (maxWordsMatch) {
        const limit = Math.max(3, Math.min(300, parseInt(maxWordsMatch[1], 10)));
        const words = result.split(/\s+/).filter(Boolean);
        if (words.length > limit) {
            result = `${words.slice(0, limit).join(' ').replace(/[.,;:!?]+$/, '')}…`;
        }
    }
    return result.trim() || reply;
}
function buildOfflineCore(messages) {
    const conversation = messages.filter((message) => message.role !== 'system' && message.content?.trim());
    const lastUser = [...conversation].reverse().find((message) => message.role === 'user')?.content ?? '';
    const prompt = lastUser.trim();
    const normalized = normalize(prompt).replace(/^[¡¿\s]+/, '');
    const task = normalized.replace(GREETING, '').replace(/^[, .¡!¿?]+/, '')
        .replace(/^yosseling\b[, ]*/, '').replace(/^por favor[, ]*/, '').replace(/[, ]*por favor[.?!]*$/, '')
        .replace(/^[¿¡]+|[.?!]+$/g, '').trim();
    const now = new Date();
    const dateText = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const timeText = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    if (!prompt) {
        return 'Estoy aquí contigo. Escríbeme lo que necesites y te respondo desde mi motor local, sin conexión.';
    }
    if (SUMMARY.test(task.slice(0, 100)) || /\bresumeme\b/.test(task.slice(0, 60))) {
        return summarize(prompt, conversation.slice(0, -1));
    }
    if (/\b(?:envia|enviar|manda|mandar|publica|abre gmail|lee mis correos|revisa mi correo|busca en internet|descarga)\b/.test(task)) {
        return 'Estoy sin conexión. No he enviado ni consultado nada. Puedo redactar un borrador local si escribes «Redacta un correo para…».';
    }
    if (/\b(?:crea|haz|genera|exporta|guarda|prepara)(?:me)?\b/.test(task) && /\b(?:word|powerpoint|pdf|documento|archivo|presentacion|docx|pptx|diapositivas)\b/.test(task)) {
        return 'Sin conexión no puedo crear ni exportar archivos. No se ha generado ningún documento. Puedes copiar este esquema local.\n\n**[Título]**\n\n- Objetivo\n- Ideas principales\n- Próximos pasos';
    }
    if (task.length <= 500) {
        const answer = expenses(task) ?? convertUnits(task) ?? mathReply(task);
        if (answer)
            return answer;
        if (MATH_HINT.test(task) && /\d/.test(task) && !/[a-z]{5,}\s+(?:de|del)\s+\d/.test(task)) {
            return 'No pude resolver la operación. Revisa los paréntesis y evita dividir entre cero. Prueba «(8 + 2) × 3».';
        }
    }
    if (GREETING.test(normalized) && (!task || /^(?:como estas|como te va)$/.test(task))) {
        return '¡Hola! Soy Yosseling. Estoy **sin conexión**. Puedo calcular, convertir unidades, repartir gastos y resumir textos. ¿En qué te ayudo?';
    }
    if (THANKS.test(normalized) && prompt.length < 60)
        return '¡De nada! Me alegra poder ayudarte.';
    if (IDENTITY.test(normalized)) {
        if (/creo|hizo|creador/.test(normalized))
            return 'Fui creada por **Omar Gonzalez**. Soy Yosseling, su asistente.';
        if (/por que te llamas|nombre/.test(normalized)) {
            return 'Mi nombre es **Yosseling**, elegido en honor a una persona muy importante para Omar. Por eso lo llevo con orgullo.';
        }
        return 'Soy **Yosseling**, tu asistente. Estoy aquí para ayudarte con dudas, ideas, textos, cálculos y organización. Ahora mismo funciono en modo local, sin conexión.';
    }
    if (CAPABILITIES.test(normalized) && prompt.length < 120) {
        return `Puedo ayudarte con:\n\n- **Consultas básicas** de mi guía local.\n- **Cálculos**, porcentajes, gastos y conversiones.\n- **Resúmenes** de textos pegados, adjuntos legibles o del mensaje anterior.\n- **Redacción** de mensajes y correos.\n- **Planes** de estudio, rutinas y listas.\n- **Fecha y hora** del dispositivo.\n\nEn modo local respondo con conocimiento curado y heurísticas. Con conexión puedo buscar en internet y generar documentos, presentaciones y páginas web.`;
    }
    if (TIME.test(normalized))
        return `Son las **${timeText}** (hora de tu dispositivo).`;
    if (DATE.test(normalized))
        return `Hoy es **${dateText}**.`;
    if (PLAN.test(normalized))
        return studyPlan();
    if (EMAIL.test(normalized))
        return emailTemplate(prompt);
    const knowledge = knowledgeReply(prompt);
    if (knowledge) {
        return `**${knowledge.title}**\n\n${knowledge.body}\n\n¿Quieres que lo expliquemos con un ejemplo o que lo resuma aún más?`;
    }
    if (/\b(?:chiste|cuentame algo|dime algo)\b/.test(normalized)) {
        return 'Te dejo uno corto: ¿Por qué el libro de matemáticas estaba triste? Porque tenía demasiados problemas. 😄 ¿Quieres otro o prefieres que sigamos con lo tuyo?';
    }
    if (/\b(?:motivame|animame|estoy triste|me siento mal)\b/.test(normalized)) {
        return 'Siento que estés pasando por un momento así. No tienes que resolverlo todo hoy: elige una sola cosa pequeña que esté en tu control y hazla. Respirar, ordenar el espacio o escribir lo que sientes ya cuenta. Si el malestar es intenso o dura mucho, hablar con alguien de confianza o con un profesional puede ayudar de verdad. ¿Quieres contarme qué pasó?';
    }
    return generalGuidance(prompt);
}
export function buildOfflineReply(messages, customPrompt) {
    return applyCustomTone(buildOfflineCore(messages), customPrompt);
}
