# 25 — Качество и результаты проверок

## Выполненные проверки

| Команда | Результат | Ограничение |
|---|---|---|
| `go test ./...` (cwd `backend`) | exit 0; пакеты сообщают `[no test files]` | Не выполняются unit/integration assertions |
| `go vet ./...` (cwd `backend`, GOPROXY off) | exit 0 | Только vet для компилируемых пакетов |
| `npx tsc --noEmit` / эквивалент из предыдущего этапа | завершился успешно | Type correctness не проверяет UI runtime/API |
| `npm run lint` (cwd `frontend`) | exit 0; 0 warnings/errors | Next предупреждает, что `next lint` устаревает в Next 16 |
| `npm run build` (cwd `frontend`) | команда остановлена tool timeout 30s | Исход неизвестен; не pass и не fail |

Результаты приведены по наблюдавшимся выводам инструментов. Не утверждается, что тесты запускались на production configuration.

## Репозиторные ограничения качества

- Tracked inventory не содержит обнаруженных unit/integration/E2E test files; Go output подтверждает отсутствие тестов в пакетах.
- Не найден tracked CI workflow.
- OpenAPI/contract tests не обнаружены.
- Нет benchmark/eval corpus для retrieval/LLM extraction и измерений качества памяти.
- Не выполнялись migrations на PostgreSQL, race detector, fuzzing, browser tests или security scanners.

## Следующие gates

1. Добавить unit tests на pure helpers/auth/URL validation/extractors.
2. Disposable Postgres integration tests для migration + CRUD + tenant isolation + transaction rollback.
3. Mock-server tests для OpenRouter/S3/webhooks и retries.
4. UI E2E для signup → instance → ingest → query → delete.
5. CI: Go test/vet/race (по возможности), TypeScript, lint, build, migrations and contract checks; cache/timeout обоснованно настроить.

Повторить Next production build локально/CI с большим timeout, прежде чем считать container build готовым.