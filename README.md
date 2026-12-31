# Eñe

Un chatbot en español con Gemini, listo para Vercel. Sin framework, sin build y sin dependencias.

- Respuestas en vivo, con botón para detenerlas
- Markdown seguro: tablas, listas y código con botón de copiar
- Conversaciones guardadas solo en el navegador de cada persona
- Tema claro y oscuro, y diseño para teléfono
- La API key vive en el servidor y nunca llega al navegador

## Configurar la API key en Vercel

1. Crea una key en [Google AI Studio](https://aistudio.google.com/apikey).
2. En tu proyecto de Vercel abre **Settings > Environment Variables**.
3. Agrega `GEMINI_API_KEY` con tu key, marcada como *Sensitive*.
4. Vuelve a desplegar: **Deployments > Redeploy**. Las variables solo se aplican a despliegues nuevos.

| Variable | Obligatoria | Para qué sirve |
| --- | --- | --- |
| `GEMINI_API_KEY` | Sí | Tu key de Gemini |
| `GEMINI_MODEL` | No | Cambia el modelo. Por defecto `gemini-helium` |

Si el modelo principal está saturado, sin cuota o tarda más de 7 segundos en empezar, responde
`gemini-3.5-flash-lite`, y durante un minuto los mensajes van directo a ese respaldo.

Nunca escribas la key en el código: este repositorio es público.

## Usarlo en tu computadora

Necesitas Node 22 o más nuevo.

```bash
cp .env.example .env   # y pega tu key en .env
npm run dev            # http://localhost:3000
npm test
```

## Cómo está organizado

| Ruta | Qué hace |
| --- | --- |
| `api/chat.js` | La función de Vercel: `POST` responde, `GET` dice si hay key |
| `lib/chat.js` | Validación, límites, llamada a Gemini y errores |
| `public/` | La página: `js/app.js` la controla y `js/mascot.js` anima a Eñe |
| `scripts/dev.js` | Servidor local |

## Límites

El chat es público: cualquiera con el enlace gasta tu cuota de Gemini. La función acepta 20 mensajes por minuto
por visitante y solo desde su propia página, pero cada instancia del servidor lleva su propia cuenta. Para un límite
estricto, agrega una regla de *rate limiting* en el Firewall de Vercel para `/api/chat`.

Las fuentes Truculenta, Asap y Chivo Mono usan la licencia SIL Open Font License, incluida en `public/fonts/`.
