# Eñe

Un chatbot en español, hecho con Gemini.

**Pruébalo aquí: [chatbot-roan-rho-59.vercel.app](https://chatbot-roan-rho-59.vercel.app)**

Responde en vivo, guarda tus conversaciones en tu navegador y tiene tema claro y oscuro.

## Usarlo en tu computadora

Necesitas Node 22 o más nuevo y una API key de [Google AI Studio](https://aistudio.google.com/apikey).

```bash
cp .env.example .env   # pega tu key en GEMINI_API_KEY
npm run dev            # abre http://localhost:3000
```

## Publicarlo en Vercel

Agrega `GEMINI_API_KEY` en **Settings > Environment Variables** y vuelve a desplegar. Nunca escribas la key en el
código: este repositorio es público.
