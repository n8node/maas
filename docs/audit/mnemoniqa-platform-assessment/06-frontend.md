# 06 — Frontend

## Технологии и маршруты

Frontend — Next.js App Router, React 19, TypeScript и Tailwind. В `frontend/src/app/` насчитано 38 страниц: auth/register/login, instances, agents, files, billing, API keys, webhooks, LLM settings, quickstart и superadmin sections. Это подсчёт файлов `page.tsx`, не число проверенных UI сценариев.

## API и аутентификация

`frontend/src/lib/api.ts` и `admin-api.ts` содержат fetch wrappers; токен обслуживается `frontend/src/lib/token.ts`. User pages используют Bearer JWT; auth state часто определяется на клиенте после загрузки. Это не server-side access control: безопасность должна оставаться на backend.

## Memory surfaces

Под каждый тип выделены panels/wizards. Интерфейсы Wiki/Graph/Episodic/RAG имеют разные API data flows. Reflective UI честно сообщает о недоступных patterns/tensions/action log. Core memory route содержит текст, что viewer/audit timeline/rollback появятся позже.

## Сопоставление UI с backend

- Agent wizard включает Merge strategy, synthesis model, contradictions, self-editing tools/rate limits и snapshots; соответствующий набор не подтверждён backend API.
- Agent page использует demo/static показатели (подтверждено кодом компонента; см. [26 UX](26-ux-and-maturity.md)).
- Episodic `Run decay` отображает объяснение, что отдельная batch job недоступна; preview вычисляется в UI.
- Суперадминские flags редактируют JSON settings; backend не применяет их в features.
- Некоторые экранные KPI отображают нули/fallback или «coming soon».

## Инженерная проверка

`npm run lint` успешен (0 warnings/errors), TypeScript `tsc --noEmit` ранее успешен. Попытка `npm run build` завершилась tool timeout через 30 секунд; build outcome неизвестен. ESLint путь `next lint` в выводе помечен deprecated.

## Рекомендации

1. Сформировать UI capability matrix и пометить mock/demo/runtime источники данных.
2. Не отображать управляемые настройки, если backend не хранит/не применяет их.
3. Добавить E2E critical flows и API contract tests.
4. Выполнить production build в CI с достаточным timeout.