# 17 — LLM providers и BYOK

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