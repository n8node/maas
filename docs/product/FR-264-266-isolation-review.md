# FR-264–FR-266 — проверка изоляции личных данных

**Статус:** targeted runtime review прошёл; FR остаются `IN_REVIEW` / `PARTIAL`, это не security certification.  
**Объём:** личные memory instances, документы, агенты и ограниченный platform-superadmin API metadata access; без организаций/общих пространств.  
**Среда:** синтетические пользователи и данные; fresh disposable loopback PostgreSQL; fake S3 HTTP service на loopback; production не использовался.

## Подтверждённые дефекты и исправления

- Nested RAG chunk list/delete handlers теперь сначала подтверждают ownership parent instance через authenticated principal и возвращают `404` для чужого instance. Чтение/удаление source/chunk также не раскрывает чужие дочерние ID.
- Wiki handlers теперь fail closed для всех рассматриваемых nested source/concept/action-log/gardener resources: ownership родительского instance проверяется до чтения или мутации child ID. Ошибки неизвестного/чужого instance нормализуются в `404`.
- Presigned upload completion и async enqueue раньше могли делать S3 `HeadObject` прежде проверки владельца instance. Теперь проверка parent и object-key prefix выполняется до внешнего обращения; background worker повторяет обе проверки до `GetObject`.
- Download presigning и удаление tracked objects теперь проверяют, что сохранённый object key соответствует authenticated account и parent instance; посторонний ключ не подписывается и не удаляется.
- Impersonation request auditing хранит actor/target, HTTP method и chi route template, без body/query/path IDs; при ошибке audit insert запрос отклоняется (`503`). Выдача impersonation token тоже прекращается при ошибке start-event audit.

## Runtime-покрытие

`TestPersonalDataOwnershipIsolation` прошёл на новой disposable loopback PostgreSQL; Goose применил 25 существующих миграций. Регрессия использует только синтетические учётные записи `example.invalid` и проверяет:

- Положительные и отрицательные запросы к личным instances и тестовые fixtures для RAG, Wiki, episodic, working, graph, reflective memory.
- RAG source/chunk и Wiki source/concept/action/proposal child IDs; owner read/write/delete и отказ второго account.
- Working session/key access, episodic scopes, graph entity traversal, reflective reaction endpoints.
- Agents/layers/query/ingest и попытки foreign user читать/менять слой.
- Stored file/task list/get/delete/bulk-delete и отсутствие чужих IDs/keys.
- Fake S3: presigned PUT URL и upload, sync completion, async completion и worker, owner download URL; foreign parent/key получает отказ до HEAD/GET.
- Synthetic superadmin: выбранные admin user/instance/agent/audit API metadata routes; обычный user получает `403` на admin route.
- Impersonation: успешная выдача стартового token, API request audit без query/body данных, отказ при недоступном audit store.

Fake S3 проверяет кодовый lifecycle без внешнего провайдера; это не доказательство совместимости с конкретным production S3 и не browser upload E2E.

## Оставшиеся ограничения

- Не выполнены браузерные E2E для пользовательских интерфейсов и панели суперадминистратора. Frontend build и статическая проверка не доказывают UI isolation.
- Проверены выбранные действия/IDs, а не полный декартов product security matrix для каждого endpoint, read/write/delete, scope, URL expiry/revocation и race/concurrency.
- Не проверялась S3-совместимость с внешним provider; только локальный synthetic fake server.
- Независимый security review изменений authentication/audit ещё требуется.
- Не менялись политика согласия владельца при impersonation, доступ суперадмина к содержимому и срок impersonation session; metadata audit не является заменой этим политикам.
- Схема/миграции не менялись. Nginx и существующая архитектура сохранены.
- Следовательно, не присваивать `VERIFIED` требованиям FR-264–FR-266 или всем 11 измерениям. Открытые UI, admin/security и полнота матрицы оставляют FR в `IN_REVIEW`.

## Проверки

- Дополнительная unit-регрессия `backend/internal/middleware/auth_test.go`: impersonation claim с некорректным actor ID отклоняется; отсутствие audit repository для impersonated request возвращает `503` без раскрытия URL/query. Пройдена через `go test ./...` в `backend/`.
- `TestPersonalDataOwnershipIsolation` на fresh disposable PostgreSQL: пройдено; 25 migrations.
- `go test ./...` в `backend/`: пройдено после изменений.
- `go vet ./...` в `backend/`: пройдено.
- `node --test scripts/requirements.test.mjs`: пройдено (18 тестов); `node scripts/requirements.mjs check`: пройдено после обновления assessment.
- `npm run build`: пройдено; browser E2E не запускался.
- `git diff --check`: пройдено для рабочей копии; отдельный task commit не создавался, так как независимый security review и authenticated browser E2E остались обязательными незакрытыми проверками.

В последующем локальном окружении Docker/Compose, VM, существующий тестовый PostgreSQL и браузерный E2E runner недоступны/не использовались; эту интеграционную проверку повторно не запускали. Независимый security reviewer не выполнял review, поэтому unit-тест не закрывает security-review gate, а FR остаются `IN_REVIEW / PARTIAL`.

## Сохранённый старый контейнер

`mnq-isolation-test-0245f624` идентифицирован как ранее созданный loopback-only `pgvector/pgvector:pg16` контейнер, `POSTGRES_USER=mnq_test`, `POSTGRES_DB=mnemoniqa_isolation_test`, с `auto_remove=true` и anonymous local volume. В нём остались две `example.invalid` учётные записи, тестовые instance/RAG rows и одна synthetic API key row. Volume подключён только к этому контейнеру, других consumers нет; контейнер **оставлен запущенным и не изменён**. Хотя данные явно тестовые, это единственная сохранённая копия состояния, а backup/restore не проверялись, поэтому container/volume не удалялись.