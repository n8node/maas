# 17 — LLM providers и BYOK

## Инцидент: platform embeddings обходил настроенный прокси (2026-12-30)

### Симптом и подтверждение

- При прикреплении файлов в RAG пользователь получал OpenRouter `403 Access denied by security policy` на `/api/v1/embeddings`.
- В админке был включён platform-маршрут `embeddings` с активными provider/model и заданным `proxy_id`. Режим пользователя — `platform`; прокси был включён, зашифрованные поля пула и активного URL присутствовали.
- Сетевой захват во время попытки показал исходящие подключения backend-контейнера напрямую к IP OpenRouter на TCP/443, а не к заданному прокси. Так подтвердили, что прокси проверки в админке и proxy в `llm_model_routing` — разные вещи, и диагностику нужно вести на runtime-пути ingestion.

### Причина

В `LLMProviderRegistryRepo.ResolveRoute` для platform-only scope строился запрос с `ORDER BY 0`. PostgreSQL интерпретирует числовое выражение в `ORDER BY` как номер позиции выходного столбца; позиция `0` недопустима, поэтому разрешение маршрута завершалось ошибкой. До исправления ошибка терялась в булевом результате `registryRoute`, из-за чего platform embeddings могли перейти к legacy-клиенту без proxy транспорта.

### Исправления и подтверждение результата

- Коммит [`dc10b18`](https://github.com/n8node/maas/commit/dc10b18): platform embeddings fail closed — если системный маршрут настроен или проверка его наличия завершилась ошибкой, legacy-клиент не используется. При проблемах сборки маршрута/proxy пишутся структурированные безопасные WARN-логи с причиной; credentials, proxy URL и содержимое пула не логируются.
- Коммит [`44c4977`](https://github.com/n8node/maas/commit/44c4977): исправлен platform-only `ORDER BY 0` на `ORDER BY r.scope_type`, что позволило PostgreSQL разрешить системный маршрут.
- После включения fail-closed в логах появились `route_resolution_error` для `embeddings`; это отделило ошибку выбора маршрута от сетевого отказа провайдера. После исправления SQL и пересборки backend пользователь подтвердил, что прикрепление файлов заработало.
- Проверки перед публикацией: `go test ./internal/memory ./internal/repository ./internal/llmproxy ./internal/openrouter`; для SQL hotfix — `go test ./internal/repository ./internal/memory`.

### Как диагностировать повтор

1. Убедиться, что пользователь в режиме `platform`, и проверить активный маршрут `embeddings`, provider/model и `proxy_id` в `llm_model_routing`.
2. Посмотреть WARN-логи `platform embeddings route` и `registry embeddings route`: поле `reason` локализует отказ до отправки HTTP-запроса. При `route_resolution_error` проверить SQL в `ResolveRoute` и фактическую версию собранного backend.
3. Повторить ingestion под `tcpdump`: прямое соединение backend к OpenRouter:443 при наличии настроенного proxy указывает на обходной путь; соединение backend к адресу прокси означает, что маршрутный прокси применён, и дальше проверяется ответ провайдера/выходной IP прокси.
4. Не публиковать plaintext proxy pool, proxy credentials, API key или полный `docker inspect` env. В БД `proxy_urls_enc` и `active_url_enc` должны быть заполнены, но сами длины шифротекста не доказывают успешную runtime-расшифровку.

### Ссылки на исправление

- Победа подтверждена пользователем после деплоя `44c4977`.
- Маршрутизация и proxy transport: `backend/internal/repository/llm_routing.go`, `backend/internal/memory/llm_resolve.go`, `backend/internal/memory/registry_resolve.go`, `backend/internal/llmproxy/transport.go`.

## Обновление 2026-12-29: маршруты embeddings

- В режиме platform пользовательские RAG и file-ingest операции используют сохранённый в реестре platform-маршрут для соответствующей операции (`embeddings`, `vision_ocr` и др.); если маршрута нет, сохраняется legacy platform-конфигурация. Если выбранный маршрут есть, но его клиент или прокси не удаётся создать, запрос не должен незаметно переключаться на legacy-клиент.
- Метаданные размерности модели из каталога не должны отключать выбранный маршрут. Для текущей схемы PostgreSQL `vector(1536)` runtime использует 1536 и проверяет фактический размер ответа провайдера.
- Запрос embeddings отправляется на OpenAI-compatible `/embeddings` с авторизацией bearer. Необязательные `HTTP-Referer` и `X-Title` для него не добавляются.
- Извлечение текста из PDF и старых офисных файлов отправляется через выбранный маршрут `vision_ocr` на `/chat/completions`; этот клиент также не добавляет `HTTP-Referer` и `X-Title`, чтобы запрос совпадал по заголовкам с проверкой маршрута в админке.
- Для маршрута с прокси рабочий RAG/file-ingest запрос использует proxy ID из `llm_model_routing.proxy_id` для `embeddings`; прокси провайдера для проверок и загрузки каталога является отдельной настройкой. Если маршрут задан, ошибка его конфигурации не должна запускать legacy-запрос напрямую без прокси.
- Если в пуле маршрута включено автоматическое переключение, ответ HTTP 403 повторно отправляется через следующий указанный прокси (только при возможности повторить тело запроса). Если все прокси отвергнуты, наружу возвращается последний ответ 403.
- Регрессионные проверки покрывают OpenRouter-совместимый запрос без attribution-заголовков и выбор ширины вектора при отсутствующих/несовпадающих метаданных каталога.

## Provider implementation

`backend/internal/openrouter/chat.go` и `embeddings.go` реализуют HTTP-клиенты с timeout 120s, OpenAI-compatible JSON API и platform defaults из config. В исследованном пути — обычный request/response completion и embedding; streaming/function calling не подтверждены. OpenRouter API key нужен для platform LLM paths; без него часть функций fallback/disabled.

## BYOK

Пользователь может сохранить mode, arbitrary HTTP(S) base URL, model IDs и API key через `/user/llm-settings`. Ключ шифруется AES-256-GCM через `usersecrets.Cipher`, ключ шифрования задаёт `USER_LLM_SECRETS_KEY` (32-byte base64 key). Если cipher не настроен, BYOK save отключён. Client затем decrypts key и создаёт chat/embedding client к пользовательскому URL. Embedding output fixed to DB default dimension 1536.

## Privacy/security tradeoffs

- Запросы и содержимое памяти отправляются выбранному LLM endpoint; правила проекта описывают privacy ожидания, но фактическая сеть/политика retention поставщика не проверялась.
- BYOK URL допускает любую схему только из HTTP/HTTPS, без заметной проверки hostname/IP/private ranges. Сервер создаёт outbound client — SSRF surface и риск передачи provider credentials внутреннему/подменённому endpoint.
- Не подтверждены allowlist, egress proxy, DNS/IP pinning или redirect policy для chat/embeddings.
- Key rotation/backup/restore для `USER_LLM_SECRETS_KEY` не оценены; потеря ключа сделает ciphertext недоступным.
- LLM prompt injection, refusal handling, structured output robustness и cost accuracy не тестировались.

## Рекомендации

Добавить безопасную политику разрешённых endpoint, запрет private/link-local/metadata IP после DNS resolution, redirect validation и сетевой egress controls; тесты на DNS rebinding. Документировать передачу данных и retention, encrypt secrets с versioned envelope/KMS в production, ограничивать model/base URL изменениями и фиксировать usage/latency/error budgets.