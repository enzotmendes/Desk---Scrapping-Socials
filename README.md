# Criativos Hub — Pipeline de Coleta e Análise de Conteúdo

Plataforma completa para **scraping, transcrição e análise inteligente de conteúdo** das principais redes sociais (Instagram, YouTube, Meta Ads Library). Coleta posts/vídeos/anúncios de concorrentes, transcreve áudio com Whisper, analisa visuais com Claude e gera material readaptado: hooks magnéticos, roteiros e ranking dos melhores conteúdos.

> 📌 Projeto desenvolvido em ambiente corporativo com autorização para uso como portfólio.

---

## ✨ Features

### 🕷️ Scrapers (Instagram)
- **Estáticos** — coleta posts de imagem, gera análise visual com Claude
- **Carrossel** — múltiplas imagens, OCR + leitura ordenada
- **Vídeos** — download via yt-dlp, transcrição Whisper, análise multimodal
- Todos rodam em **background** (FastAPI BackgroundTasks) — webhook responde 200 imediato

### 🎯 Meta Ads Intelligence
- Coleta sistemática da **Meta Ads Library** via Apify
- Deduplicação por `ad_id` com upsert nativo Postgres
- Análise de criativos de concorrentes (texto + imagem + CTA)

### 📺 YouTube
- Download e transcrição de vídeos
- Geração automática de **cortes virais** baseados em hooks identificados
- Callback OAuth para acesso a canal próprio

### 🧠 Geração de Conteúdo
- **Hooks Magnéticos** — extração das primeiras frases de maior retenção
- **Roteiro Pauta Quente** — gera roteiros novos baseados em posts de inspiração
- **Best Content Ranking** — score automatizado de listas de posts (engagement, copy, visual)

### 📊 Frontend
- Visualização de coletas por fluxo (estáticos / carrossel / vídeos / ads)
- **Readaptados** — biblioteca de hooks/roteiros gerados
- Exportação em **PDF (jspdf)** e **DOCX (docx)**
- Chat com markdown rendering (`react-markdown`)

---

## 🛠️ Stack

### Backend (Python)
| Camada | Tech |
|---|---|
| Framework | FastAPI 0.115 + Uvicorn |
| HTTP client | httpx (async) |
| LLM | Anthropic Claude (Messages API) |
| Scheduler | APScheduler |
| Video | yt-dlp |
| Storage | Supabase Postgres (REST + RLS) |
| Auth | Supabase JWT |
| Edge functions | Deno (Apify proxy + YouTube callback) |
| Deploy | Railway (Procfile) |

### Frontend (React)
| Camada | Tech |
|---|---|
| Framework | React 19 + Vite |
| Linguagem | TypeScript |
| UI | Tailwind v4 · Radix UI · Lucide |
| Routing | react-router-dom v7 |
| Animação | Framer Motion |
| Export | jspdf · docx · file-saver |
| Markdown | react-markdown |
| Auth + DB | Supabase JS |

### Infra & Integrações
- **Apify** — Instagram Scraper, Meta Ads Library, YouTube extractor
- **Supabase** — Postgres + Auth + Edge Functions + Storage
- **Anthropic Claude** — análise visual, transcrição enriquecida, geração

---

## 📐 Arquitetura

```
.
├── Fluxos em Python/              # Backend FastAPI
│   ├── main.py                    # App + 8 endpoints webhook/REST
│   ├── config.py                  # Env + Supabase headers
│   ├── utils.py                   # Helpers (HTTP, retries, RLS bypass)
│   ├── prompts.py                 # System prompts Claude
│   ├── flows/
│   │   ├── estaticos.py           # Pipeline imagens
│   │   ├── carrossel.py           # Pipeline carrosséis
│   │   ├── videos.py              # Pipeline vídeos (Whisper + Claude)
│   │   └── ad_intelligence.py     # Meta Ads Library
│   ├── roteiro.py                 # Geração de roteiros
│   ├── bestcontent.py             # Ranking
│   ├── criativos-standalone/      # Edge functions Supabase
│   │   └── supabase/functions/
│   │       ├── apify-proxy/       # Proxy seguro pra Apify
│   │       └── youtube-callback/  # OAuth callback
│   ├── requirements.txt
│   └── Procfile                   # Railway deploy
│
├── frontend/                      # React + Vite SPA
│   └── src/
│       ├── pages/
│       │   ├── Login/
│       │   ├── ScrappingEspecifico/   # Scraper UI
│       │   ├── Inspiracao/            # Biblioteca de posts coletados
│       │   ├── Readaptados/           # Hooks + roteiros gerados
│       │   ├── TranscritorInstagram/
│       │   ├── TranscritorYouTube/
│       │   ├── YouTube/
│       │   ├── AdIntelligence/
│       │   └── Usuarios/
│       ├── components/
│       ├── contexts/
│       ├── hooks/
│       └── integrations/
│
└── supabase/                      # Migrations + RLS policies
```

---

## 🔌 Endpoints backend

| Método | Rota | Função |
|---|---|---|
| GET | `/health` | Health check |
| POST | `/webhook/estaticos` | Pipeline imagem (background) |
| POST | `/webhook/carrossel` | Pipeline carrossel (background) |
| POST | `/webhook/videos` | Pipeline vídeo + transcrição |
| POST | `/ad-intelligence/collect` | Trigger coleta Meta Ads |
| POST | `/webhook/ad-intelligence` | Callback Apify Meta Ads |
| POST | `/roteiro/generate` | Gera roteiro a partir de inspirações |
| POST | `/bestcontent/rank` | Ranking de listas de posts |

---

## 🚀 Setup local

### Backend
```bash
cd "Fluxos em Python"
python -m venv venv
venv\Scripts\activate    # Windows
pip install -r requirements.txt
cp .env.example .env     # configurar
uvicorn main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
cp .env.example .env
npm run dev              # http://localhost:5173
```

### Variáveis de ambiente (backend)
```env
SUPABASE_URL="https://xxxxx.supabase.co"
SUPABASE_ANON="eyJhbGc..."
SUPABASE_SERVICE_KEY="eyJhbGc..."

ANTHROPIC_API_KEY="sk-ant-..."
APIFY_TOKEN="apify_api_..."
```

### Variáveis de ambiente (frontend)
```env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_BACKEND_URL="http://localhost:8000"
```

---

## 📊 Destaques técnicos

- **Background jobs sem fila externa** — FastAPI `BackgroundTasks` + APScheduler resolvem 90% sem precisar de Redis/Celery
- **Upsert nativo Postgres** — `Prefer: resolution=merge-duplicates` na REST do Supabase = dedupe sem código custom
- **Multimodal** — Claude Sonnet recebe imagem + texto + transcrição Whisper na mesma chamada
- **Edge functions pra segurança** — Apify token nunca trafega no client; passa pelo proxy Deno
- **RLS-friendly** — service_role policies explícitas pra defense-in-depth
- **Isolamento por fluxo** — cada flow em arquivo próprio, mesmo contrato (post → análise → readaptação → DB)
- **Export rico** — relatórios em PDF e DOCX gerados client-side (jspdf + docx)

---

## 📦 Deploy

- **Backend** → Railway (Procfile pronto)
- **Frontend** → Vercel
- **DB + Edge Functions** → Supabase (migrations versionadas em `supabase/`)

---

## 📄 License

MIT © Enzo Mendes
