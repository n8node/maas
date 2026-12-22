# Mnemoniqa — оценка функциональных требований относительно текущей реализации

**Дата оценки:** 2026-12-17  
**Исходный код:** `21712f8aa1f4e0f5ea2ec17f5684aeb263d816bb`  
**Документ требований:** `MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md` в корне рабочей копии. На момент оценки файл не отслеживается Git и не менялся.  
**Объём:** анализ требований против текущего tracked-кода и ранее проведённого статического аудита. Это не независимый runtime-аудит каждой функции.

## 1. Краткий вывод

Список описывает не набор небольших улучшений существующего Mnemoniqa, а переход от нынешнего **MaaS/dashboard MVP для memory instances** к широкой универсальной AI-платформе: чат, проекты, совместные пространства, документы, поиск в интернете, инструменты/агенты, выполнение кода, мультимедиа, автоматизация, интеграции, корпоративная идентичность и биллинг.

Такую эволюцию **технически можно сделать поэтапно**, не переписывая всё приложение. Но нельзя понимать фразу «сохранить архитектуру» как запрет на изменение моделей данных и внутренних границ. Проекты/организации, чат, несколько владельцев памяти, worker-процессы, потоковая генерация и безопасное исполнение инструментов требуют новых доменных сущностей и, вероятно, отдельных runtime-компонентов. Их можно вводить постепенно, сохраняя Go/Next/PostgreSQL и обратную совместимость API.

Главный риск — не невозможность объёма, а попытка делать весь список одновременно до согласования **ядра продукта, владения данными, модели памяти, permissions, billing и контракта AI runtime**. В таком случае вероятны дублирующие модели, несовместимые migrations, ложные UI-функции и архитектурные переделки.

### Предварительная количественная картина списка

В документе **294 маркированных функциональных пункта**:

| Исходный статус | Количество | Как трактовать после сверки |
|---|---:|---|
| `ЕСТЬ` | 19 | Есть базовый механизм/страница, но это не гарантирует полноту заявленной функции |
| `ДОРАБОТАТЬ` | 56 | Верная категория для многих областей, но часть пунктов — пробелы или placeholders, а не просто доведение качества |
| `ДОБАВИТЬ` | 219 | Обычно не подтверждено в текущем runtime; отдельные пункты уже имеют зачатки или административные endpoints |

Подсчёт относится к пунктам со статусами, а не к заголовкам-приоритетам P0–P3 и итоговой структуре. Сам список предварительный; пункт «ЕСТЬ» не следует считать приёмочным результатом.

## 2. Шкала фактического статуса

- **Есть и подтверждено кодом** — найдены backend path, persistence/API или работающая интерфейсная связка. Runtime/production всё равно может быть не проверен.
- **Есть основа, нужна доработка** — существует часть механизма, но нет заявленного полного поведения, метрик, гарантий или управления.
- **UI/конфигурация без подтверждённого эффекта** — форма, вкладка, JSON-setting или значение есть, но backend не выполняет обещанное действие.
- **Не найдено в tracked реализации** — нет подтверждённой реализации в исследованной ревизии. Это не утверждение о внешней инфраструктуре вне репозитория.
- **Требует отдельной проверки** — по исходникам нельзя ответственно заключить о корректности/полноте, особенно для безопасности, tenancy, производительности и коммерческих операций.

Макеты из неотслеживаемого `design/`, текст `.cursor/rules/`, roadmap и пользовательские формулировки требований сами по себе не доказывают реализацию. Исполняемым основанием служат зарегистрированные маршруты, handlers/services, миграции и реальные frontend API calls.

## 3. Сопоставление по разделам

### 3.1. Универсальный AI-чат — в основном не найдено

В текущем API нет подтверждённого `/chat`, `/conversations` или хранения chat messages/threads. LLM-клиент умеет обычный синхронный запрос к OpenAI-compatible `chat/completions`, но это внутренний вызов для memory extraction/query, а не пользовательский чат. Streaming/SSE, диалоги, ветвление, edit/regenerate, поиск/экспорт истории, временные чаты и публичные ссылки не обнаружены.

Выбор пользовательского BYOK endpoint существует в настройках, но не равен выбору модели для каждого чата: UI не является чат-интерфейсом, а agent API не проводит полноценный chat turn. Вложения частично возможны для ingest файлов в memory, но это не прикрепление документов/изображений к chat message и нет мультимодального чата. Пользовательские инструкции, prompt library, multi-model comparison и голосовые функции не подтверждены.

**Статус раздела:** все пункты требуют добавления; provider client — только переиспользуемая основа.

### 3.2. Шесть видов памяти и общие возможности — неравномерно, это не шесть одинаково готовых продуктов

Все шесть значений `memory_type` существуют в доменной схеме/коде, но зрелость различается:

| Вид памяти | Что подтверждено | Главные границы и недоделки |
|---|---|---|
| **RAG** | Chunks, embeddings, pgvector 1536, vector retrieval, sources, загрузка/удаление отдельных данных, базовые citations/snippets | Не подтверждены полноценные hybrid search, reranking, page citations, quality evaluation. Query analytics/coverage отсутствуют; «topics» — один filename-derived proxy на source с формульным score |
| **Wiki** | Sources/segments/concepts, LLM candidate extraction при доступной модели, ручное управление частью концептов, proposals/action log и Gardener triage/approve/reject | Это реальная основа, а не пустая заглушка; однако качество extraction/contradiction resolution не измерено, часть действий heuristic/proposal-based, а не гарантированная актуализация знаний |
| **Graph** | PostgreSQL entities/relations, extraction через LLM при наличии, fallback entity, keyword query, traversal и repair queue | Не graph database и не универсальный многошаговый planner; extraction зависит от LLM, нет подтверждённого автоматического resolver для repair queue |
| **Episodic** | Persistent episodes, user/session scope, valid-time поля/as-of фильтр, текстовый поиск, decay-weight ranking | Нет подтверждённой консолидации/оценки значимости. Часть KPI имеет fallback/estimate; кнопка batch decay только показывает пояснение, job не запускает |
| **Working** | Session/key/JSON value API, TTL, лимиты keys, list/delete/flush операций | Не динамический prompt context и не универсальное состояние задачи само по себе; text query неприменим. Обещанный `__core__`, snapshots и tool-managed memory не подтверждены как полный runtime |
| **Reflective** | Ingest сохраняет реакцию, интенсивность/valence/epistemic поля; stats и список реакций; consent можно потребовать конфигурацией | Это не полный анализ опыта: patterns/tensions всегда нулевые/не хранятся, action log недоступен, agent unified query сообщает not implemented |

Уточнение по **ручному добавлению/редактированию**: ручной text ingest уже есть; Wiki имеет управление концептами, Graph/Working имеют типоспецифические API. Но общего редактора/универсального memory manager для всех типов нет. Source snippets/citations встречаются в retrieval, но происхождение и точность цитат не одинаковы для всех типов.

**Общие возможности:** user scope и instance-level ownership существуют; одновременное retrieval нескольких слоёв есть через Agent. Но это не автоматическое запоминание из диалогов, не router, выбирающий тип памяти, и не общий project/corporate/agent-owned memory. Agent ingest требует `target_memory_type`. Пользовательская память фактически отделена owner/instance, но просмотр «что AI знает обо мне», forgetting/export, chat-level switches, универсальный retention, дедупликация, cross-type conflict resolution и достоверная аналитика не образуют готового общего слоя.

**Статус раздела:** основу шести типов сохранять и улучшать; общий lifecycle/ownership/auto-routing строить отдельно от существующих типоспецифических flows.

### 3.3. LLM и управление моделями — provider foundation есть, управления платформой пока нет

| Пункт | Оценка |
|---|---|
| OpenRouter | Есть в server config и OpenAI-compatible chat/embedding clients |
| Собственный endpoint/BYOK | Есть условно: user URL, модели и зашифрованный ключ; зависит от `USER_LLM_SECRETS_KEY` |
| Учёт токенов | Есть внутренний usage ledger/events по операциям; значения могут быть оценочными, BYOK/demo учитывать отдельно |
| Модели embeddings | Поддержка endpoint/model на уровне клиента есть, но schema требует vector(1536); произвольная размерность не поддержана без миграционной стратегии |
| Прямой OpenAI | OpenAI-compatible endpoint может быть указан как BYOK; отдельная интеграция, OAuth/billing, feature parity и validation не доказаны |
| Каталог моделей | Не найден динамический provider catalog; UI имеет фиксированные варианты в отдельных wizard, это не каталог доступности и цен |
| Параметры generation | Универсальный пользовательский control contract в chat/agent API не подтверждён |
| Стоимость и spend limits | Per-model real cost не рассчитывается. Superadmin показывает usage tokens и прямо сообщает, что currency cost needs matching pricing |
| Anthropic/Gemini/Russian/local/reasoning/multimodal | Явный список вариантов/названий в отдельных UI не равен независимому provider adapter и проверенной совместимости |
| Routing/fallback/favorites | Не подтверждены как пользовательские runtime policies |

**Статус раздела:** сохранить общий OpenAI-compatible client как adapter, но отдельно спроектировать provider/model registry, capabilities, pricing, budget accounting, retry/fallback и privacy policy. Из-за BYOK URL уже есть исходящая SSRF-поверхность; добавление провайдеров до egress policy увеличит риск.

### 3.4. AI-агенты — Agent существует, полноценного autonomous agent runtime нет

Создание агента, metadata/config, CRUD и прикрепление нескольких слоёв памяти реализованы. `UnifiedQuery` параллельно обращается к поддерживаемым memory instances и склеивает ответы; Working возвращает инструкцию к key API, Reflective query не реализован. Это orchestration/retrieval endpoint, а не цикл «модель → tool calls → выполнение → наблюдение → следующий шаг».

`UnifiedIngest` направляет запись по обязательному `target_memory_type`. Отдельного auto-router в пути не видно. В UI wizard есть системный prompt, synthesis model, merge strategy, context budget, contradiction/self-edit controls и перечень tools, но handler/runtime не подтверждает их использование в каждом запросе. Поэтому статус «создание агентов — ЕСТЬ» корректен для объекта/configuration, но «настройка», «выбор LLM агента» и «индивидуальные инструкции» нужно проверить на фактический effect.

Tools, MCP, planning, multi-step execution, autonomy, multi-agent delegation, schedule/event trigger, task history, spend guard, user approval, public sharing, Marketplace и embed widget в tracked runtime не подтверждены. Фоновые file jobs не являются фоновым выполнением задач агента.

**Статус раздела:** сначала определить conversation/turn contract и минимальный bounded tool runtime; не называть текущий memory aggregator автономным агентом.

### 3.5. Документы и базы знаний — ingest/search foundation есть, document intelligence ограничен

- Загрузка есть: multipart и, если оператор настроил S3-compatible storage, presigned direct upload. Загрузка связана с memory instance, не с проектом.
- Фактически parser поддерживает text/markdown/CSV/JSON/log/TSV, basic HTML stripping и DOCX. PDF и legacy DOC прямо отклоняются. XLSX/PPTX/OCR/table extraction не реализованы. Наличие этих форматов в file hub category/иконках — лишь классификация/отображение, не parser.
- RAG использует vector(1536) search. Episodic использует текстовый full-text/`ILIKE` path, но это не полнотекстовый поиск по всем документам с управляемым индексом. Смешанный hybrid retrieval/reranking не подтверждён.
- Citation snippets существуют, однако для документов нет подтверждённых page anchors. RAG topic UI не является семантической кластеризацией.
- Несколько независимых knowledge base можно приближённо представить разными instances, но нет project/org-level shared KB и ACL framework.
- URL crawling, site indexing/refresh, versioning, document folders, preview и source sync не обнаружены.

**Статус раздела:** базовый текстовый ingest и поиск есть; DOCX существует уже сейчас, его следует перевести из `ДОРАБОТАТЬ` в «частично есть, проверить качество/безопасность». Для сложных форматов важны parser isolation, decompression limits, OCR pipeline и provenance.

### 3.6. Проекты и рабочие пространства — не найдены

`memory_instance` и dashboard grouping не являются проектом с несколькими чатами, участниками, общими инструкциями, общими файлами/памятью, приглашениями, ролями, архивом и export. Схемы `projects`, `organizations`, project memberships и invites не обнаружены.

Это не просто новая страница: workspace становится владельцем данных и объектом авторизации. Его нужно проектировать до реализации chat sharing, corporate memory и published agents, а не добавлять как папку поверх user-owned records.

### 3.7. Создание файлов и артефактов — не найдено

Текущий file storage/ingest предназначен в основном для **загрузки оригинала и извлечения текста**, а не генерации DOCX/XLSX/PPTX/PDF. HTML frontend и графовые визуализации не являются AI-generated artifacts service. Не найдены artifact records, editor/version history, template library или export pipeline.

Для заявленных документов нужно отдельно определить форматирование, шаблоны, renderer, редактирование/версии, безопасное скачивание и права доступа.

### 3.8. Анализ данных — не найдено, кроме текстовой загрузки CSV

CSV может пройти как текстовый документ для памяти; это не табличный analysis engine. Python execution/sandbox, dataframes, charts/dashboard generation, database connectors, forecasting и dataset export не обнаружены. Выполнение произвольного Python требует отдельной изолированной вычислительной среды, quotas, network/file policy и контроля стоимости.

### 3.9. Интернет-поиск и research — не найдено

Web search, webpage fetch/read, image search, sourced answers, deep research, monitoring и scheduled research endpoints не обнаружены. Webhook URL — только outbound delivery к пользовательскому endpoint, это не web-search integration.

Для search crawler понадобятся source attribution, freshness, robots/terms policy, cache, safe fetch/SSRF защиты и asynchronous orchestration.

### 3.10. Изображения, аудио и видео — не найдено

Не подтверждены image generation/vision, OCR, STT/TTS, voice dialogue, audio/video transcription, meeting analysis или video generation. S3 MIME/file category и картинки в UI не доказывают мультимодальный обработчик или модельный provider.

Это отдельные media pipelines с большими payloads, длительными задачами, стоимостью, privacy controls и проверками контента.

### 3.11. Внешние интеграции — REST/API keys/webhooks есть, остальное в основном отсутствует

- **Есть:** REST `/api/v1`, API keys, user-authenticated webhooks; webhook delivery хранится в PostgreSQL, подписывается HMAC и имеет retries.
- **Не эквивалентно OpenAI API для внешних приложений:** Mnemoniqa API имеет собственные `/instances` и `/agents` контракт. Совместимый outbound LLM client не превращает Mnemoniqa в inbound `/v1/chat/completions` server.
- SDK, MCP client/server и перечисленные Drive/SharePoint/Notion/GitHub/Slack/Telegram/email/calendar/1C/n8n connectors не подтверждены.
- Webhooks не являются integration marketplace, workflow engine или event-triggered agent runner.

Требование «REST API / API Keys / Webhooks — ЕСТЬ» обосновано на уровне базовых механизмов; зрелость scopes, rate limits, OpenAPI, delivery isolation и production operations требует дальнейшей проверки.

### 3.12. Автоматизация — нет workflow/scheduler; есть ограниченные технические фоновые операции

File ingest tasks и webhook polling — in-process background work с сохранением строк в PostgreSQL и recovery на старте. Это не пользовательские отложенные/повторяющиеся задачи, планировщик, условные triggers, цепочки агентов, workflow builder, notification center или automation history.

Не следует считать наличие goroutine готовой платформой фоновой автоматизации: нет подтверждённого отдельного worker service, scheduler, leases для масштабирования и job UX для произвольных пользовательских задач.

### 3.13. Пользователи и корпоративный функционал — базовая single-user auth, не организации и сессии

Регистрация, login, `/auth/me`, user records, API keys и superadmin/user roles есть. В терминах требований:

- **Личный кабинет/управление профилем:** user identity и настройки LLM/тариф видны, но профильный API редактирования имени/почты/локали не подтверждён.
- **Активные сессии:** JWT access token хранится в localStorage, отдельное управление сессиями/revoke-all/recent logins не найдено.
- **Роли:** есть `user`/`superadmin`; это не RBAC, custom roles/permissions или ресурсный ACL.
- Организации, team memberships, invites, SSO/OAuth, shared memory/agents, employee quotas, enterprise audit policies и white-label не обнаружены.

Переход на shared workspace затронет ownership, а не только UI; см. раздел о конфликтах ниже.

### 3.14. Суперадминка — реальные операторские функции плюс пробелы/заглушки

**Реально есть:** user list/details/status/password/admin impersonation, планы/packages, token grants, запись manual payments, S3 settings, graph ingest prompt, usage aggregates/CSV, admin audit, ограниченный funnel и health `/health`.

**Частично/не соответствует названию требования:**

- Subscription/plan state управляется внутренней моделью; нет PSP reconciliation.
- «Управление LLM-провайдерами/каталогом моделей» не подтверждено: admin может задавать отдельный graph system prompt, но не полноценный catalog/provider policy.
- «Доступность функций» выглядит как UI для JSON `feature_flags`; backend сохраняет значение, но потребителей/guards не найдено. Это фактически настройка без применения.
- Plan editor редактирует планы, но dynamic feature flags и entitlement enforcement нужно проверять по каждому feature.
- «LLM costs» показывает tokens по типу memory и сам сообщает, что денежная оценка требует model pricing.
- MRR — сумма месячных цен активных подписок, то есть внутренний estimate, не сверенная выручка.
- Health проверяет PostgreSQL ping, не сервисы/LLM/S3/worker SLA. Workers status возвращает пустой queue с пояснением, что queues не exposed.
- Promocode list/create/activate действительно имеет backend endpoints; применение промокода в self-serve payment flow отдельно не подтверждено.
- «Security» dashboard нельзя считать security monitoring без реальных источников telemetry.

### 3.15. Коммерческий функционал — внутренние планы/балансы, не полноценный commerce

Планы, подписки, token buckets, usage events, subscribe/cancel, payment history и ручная оплата существуют в базе/API. Это основание для внутреннего entitlement/credit MVP.

Однако `PurchaseTokenPackage` создаёт internal completed payment/credit без внешнего PSP. В коде нет подтверждённого provider checkout/webhook, settlement/reconciliation, refunds/chargebacks/tax/invoice workflow или доказательства реального автоматического списания/продления. Usage ledger считает внутренние tokens, а не сам по себе фактическую стоимость каждой модели. Раздельная оплата платформы и провайдера есть только частично в BYOK-поведении/UI, не как полная финансовая сверка.

### 3.16. Безопасность — некоторые controls есть, корпоративной/security policy полноты нет

**Подтверждены основы:** bcrypt; JWT HS256/issuer validation; API-key hash и constant-time сравнение; большая часть instance paths привязывает запрос к owner user; BYOK ключ шифруется; admin routes защищены ролью.

**Нужны проверки/доработки:** полная authorization matrix/IDOR review; документы и общие scopes; защита файлов (DOCX decompression limit, malware scanning отсутствует/не подтверждён); backup restore; ошибки cleanup S3; retention/export; user audit trail; rate limiting и session revocation.

**Новые функции потребуют новой security модели:** организация/tenant isolation, provider allow/deny policy, prompt injection handling, agent action approval, DLP/PII masking, retention scheduler. Сейчас отдельные privacy настройки Reflective wizard записываются в `instance.config`, но это не подтверждает автоматическую purge/изоляцию/удаление. BYOK и webhook принимают пользовательские outbound HTTP(S) адреса без подтверждённой блокировки внутренних сетей — высокий приоритет до расширения integrations.

### 3.17. Клиентские приложения и редакции — Web есть, остальное неодинаково подтверждено

Web dashboard есть. Tailwind-компоненты местами адаптивны, но полная mobile usability проверка не выполнялась. Self-hosted docker-compose/scripts существуют, однако это ещё не гарантирует повторяемую и безопасную production редакцию; HTTPS, secrets, backups, restore и deploy failure gates требуют доработки.

В просмотренных зависимостях/коде не найден i18n framework; интерфейс преимущественно English. Поэтому русская/английская полноценная локализация не подтверждена. PWA, desktop/mobile apps, browser extension, synchronization, corporate on-prem isolation и air-gap не обнаружены.

### 3.18. Предлагаемые P0–P3 — направление, но P0 слишком широк и имеет скрытые зависимости

- **P0** объединяет как минимум chat/history/models, ingestion/auto-memory, projects, офисные документы, web search, artifact generation и security. Это несколько продуктовых vertical slices, не один релизный этап. Security hardening и проверяемая платформа должны быть prerequisites, а не пунктом рядом с остальными.
- **P1** (organizations, roles, shared knowledge, published agents, on-prem) зависит от tenant/data ownership, ACL и audit foundations; делать его до определения этих контрактов будет дорого.
- **P2** (autonomous agents, MCP, Python, research, media, schedules) требует permissions, sandboxing, budgets, jobs and provenance. Это не независимые «подключения» к текущему endpoint.
- **P3** marketplace/white label/air-gap — отдельные governance, trust, distribution и deployment programs.

Приоритеты разумнее назначать по зависимостям и ценности одного узкого сценария, а не только по категориям возможностей.

### 3.19. Итоговая функциональная структура — целевой каталог, не текущая карта продукта

Чаты, проекты, исследования, data analysis, artifacts, multimedia, automation, integrations, marketplace и teams не следует презентовать как уже существующие модули. В текущем коде основной доступный продуктовый центр — memory instances, dashboard и API; agents здесь преимущественно объединяют memory layers.

## 4. Что в требованиях лучше изменить до оценки трудоёмкости

1. **Разделить capability и implementation detail.** Например, «чат с AI» — user outcome; SSE, chat turn persistence, provider adapter и message branch — отдельные acceptance criteria.
2. **Заменить статусы на доказательные:** `работает в текущем flow`, `частично`, `UI-only`, `не найдено`, `нужна runtime-проверка`. Исходное `ЕСТЬ` слишком широко.
3. **Добавить критерий приёмки, owner, зависимости, security/privacy, data migration и метрики** к каждому крупному capability.
4. **Отделить платформенные prerequisites** (identity/tenant model, chat runtime, provider gateway, job execution, billing ledger, audit) от конечных пользовательских функций.
5. **Не считать формат в UI поддержанным форматом ingest.** Проверять реальный extractor и безопасные ограничения на каждом типе документа.
6. **Разделить “model supports feature” и “provider/model catalog предлагает эту возможность”.** Название модели в wizard — не гарантия доступности/формата/размерности.
7. **Уточнить ownership терминов:** личная память, workspace memory, shared KB, agent config, conversation history — кто владеет данными, кто может читать/удалять, как выполняется экспорт.

## 5. Возможна ли такая масштабная доработка?

**Да, технически возможна**, если понимать её как программу эволюции на несколько этапов с отдельными релизами и ресурсами, а не как «добавить все 294 пункта, сохранив каждый текущий контракт». Go + PostgreSQL + Next — достаточный старт для первых вертикальных сценариев и модульного монолита. Переписывание с нуля сейчас не следует из списка.

Но список объединяет минимум четыре масштаба продукта:

1. **Пользовательское AI-приложение:** чат, история, prompts, attachments, artifacts.
2. **Memory/data platform:** tenant scopes, indexing, structured documents, lifecycle and evaluation.
3. **Agent/workflow runtime:** tools, planning, approval, scheduler, isolated execution and jobs.
4. **SaaS/enterprise platform:** org/SSO, billing/PSP, quotas, audit, integrations, self-host/on-prem/air-gap.

Каждый из них требует собственных product contracts и эксплуатационной модели. Наличие нынешних instances, BYOK, Webhooks, Wiki/Gardener и token ledger снижает объём повторного создания соответствующих основ, но не «закрывает» целые требования из широких разделов.

Без данных о размере команды, SLA, target customers, release window, legal/data residency и бюджете нельзя дать надёжную календарную оценку. Количества 294 само по себе для оценки недостаточно: одна функция может быть UI-only формой, другая — новым multi-tenant data plane с миграцией и аудитом.

## 6. Вероятные конфликты и способы их преодоления

### 6.1. User ownership против projects/organizations

**Сейчас:** resources в основном привязаны к `user_id`; instance queries проверяют owner.  
**Будущий конфликт:** project/org memory должна быть общей для участников и иметь роли; простое добавление `organization_id` не объясняет ownership, membership, inheritance и transfer.

**Как преодолеть:** до shared features определить единый tenant/resource authorization contract: personal owner и workspace/org owner, membership, resource ACL/visibility, deny-by-default. Добавить новый слой membership/ownership миграциями expand-contract; постепенно перевести read/write paths и покрыть tests для owner/member/admin/cross-tenant cases. Не смешивать личные данные с общей памятью по неявному правилу.

### 6.2. Один Agent на instance против shared instances/multi-agent

**Сейчас:** `AddLayer` отклоняет instance, назначенный другому Agent (`ErrInstanceBusy`); Agent не принимает повторно один memory type.  
**Будущий конфликт:** общая project memory, повторное использование памяти агентами и несколько слоёв одного типа упираются в ownership/unique assumptions.

**Как преодолеть:** не снимать ограничения простым удалением проверки. Сперва определить layer relation N:M, access policy, lifecycle delete semantics, ordering, duplicate type behavior и migration для текущего `memory_instances.agent_id`. Затем перевести ссылочную модель и добавить совместимость старых данных.

### 6.3. Chat runtime против синхронного query API

**Сейчас:** обычный HTTP completion и синхронные JSON handlers; нет истории turn и streaming API.  
**Будущий конфликт:** streaming, cancel/retry/edit/branch, long-running tools и multimodal attachments требуют модели conversation/message/run, idempotency, partial output и event transport.

**Как преодолеть:** спроектировать chat domain и API отдельно от существующих memory endpoints; начать с non-streaming persist-and-reply slice либо streaming core с чётким event protocol. Сохранить старые REST API для memory SDK. Не пытаться превратить `agent/query` в бесконечный overloaded endpoint.

### 6.4. Фиксированный размер embeddings и разнообразие моделей

**Сейчас:** `vector(1536)` и читатели ожидают 1536 dimensions.  
**Будущий конфликт:** 3072/local/vendor-specific embeddings нельзя безопасно записать в ту же колонку/индекс.

**Как преодолеть:** ввести модель/версию embedding в index/source metadata, migration/dual-index strategy и explicit re-embedding jobs. Не смешивать vectors разных моделей в одном ANN index без чёткого partitioning. Сохранить текущие 1536 как legacy/default path до завершения миграции.

### 6.5. In-process goroutines против automation и горизонтального масштаба

**Сейчас:** file jobs и webhook dispatcher исполняются внутри API процесса; атомарный multi-replica lease не подтверждён.  
**Будущий конфликт:** scheduled research, workflows, agent runs и multimodal tasks создадут долгие, повторяемые и пользовательски видимые jobs.

**Как преодолеть:** определить общий job contract (state machine, idempotency key, claim/lease, retries, cancellation, audit, output, retention), затем отделить worker execution от web request. Внешний брокер может появиться позже; до этого Postgres-backed queue можно сделать управляемой, но не оставлять ownership задач на произвольных goroutine. Существующие file tasks мигрировать поэтапно.

### 6.6. JSON config/flags против управляемых entitlements

**Сейчас:** agent/instance configs гибкие JSON; `feature_flags` сохраняется, но не применяется.  
**Будущий конфликт:** plan limits, org policy и runtime switches оказываются размазаны по UI, JSON и SQL checks.

**Как преодолеть:** единый entitlement/policy service и typed capability registry; каждое значение должно быть прочитано в server-side enforcement path, логироваться и тестироваться. JSON оставить для extension metadata, не для единственного механизма доступа/безопасности.

### 6.7. Billing token ledger против real payments/LLM cost

**Сейчас:** token accounting и внутренние payment rows; покупка пакета прямо реализована как внутренний complete без PSP.  
**Будущий конфликт:** аналитические числа будут называться выручкой/затратами, хотя не происходили settlement/provider cost reconciliation.

**Как преодолеть:** разделить usage, platform credits, provider-reported cost и external payment ledger. Добавлять PSP через idempotent webhook/reconciliation, не менять задним числом семантику старых payment records. Не показывать estimated tokens как точную денежную себестоимость.

### 6.8. Privacy/security против tools, connectors и file handling

**Сейчас:** arbitrary outbound webhook/BYOK URLs, DOCX extraction с неограниченным `io.ReadAll` decompressed XML, token в localStorage, user-level isolation; нет доказанного sandbox для кода/tools.  
**Будущий конфликт:** web crawling, MCP, Python, connectors, prompt memory и agents многократно увеличат egress и blast radius.

**Как преодолеть:** закрыть outbound egress/SSRF и parser limits до connectors; threat model на каждый tool; sandbox с CPU/memory/time/network quotas; least privilege + approval; consent/retention/export/delete; red-team/integration tests в изолированной среде. Prompt injection считать не только «LLM prompt issue», а границей доверия данных и инструментов.

### 6.9. Frontend options против server truth

**Сейчас:** некоторые wizard controls и KPI не имеют подтверждённого backend effect; admin flags UI хранит JSON, worker status пустой.  
**Будущий конфликт:** пользователь включил опцию в UI, но запрос её игнорирует; оператор считает analytics реальными.

**Как преодолеть:** feature registry с backend ownership, API schema, persistence, policy enforcement, data source и acceptance test. Скрывать controls, пока нет end-to-end implementation; для placeholders показывать «планируется», не fake state. UI contracts тестировать против API.

### 6.10. Параллельные команды и database/API collision

**Вероятный конфликт:** несколько функций создают разные `workspace_id`, `project_id`, `tenant_id`, независимые migrations, похожие job tables, incompatible config JSON или дублируют authz.

**Как преодолеть:** назначить владельцев общих доменов; вести ADR и единую data model/API contract; каждый change — migration owner, compatibility plan и schema review; migration numbering/merge policy; CI с чистым migration chain, OpenAPI contract, integration/tenant tests. Не разрешать двум workstreams одновременно менять один ownership/authorization contract без согласованного ADR.

## 7. Рекомендуемая программа реализации

Это последовательность исследования и принятия решений, не утверждённый roadmap.

### Этап A — Стабилизировать основу и исправить ложные сигналы

- Создать capability matrix и привести UI/quickstart в соответствие с реальными API.
- Добавить CI: build, tests, migration check, typecheck/lint; добиться реальных tests, а не только compile.
- Закрыть приоритетные SSRF/parser risks и определить secrets/backup/retention policy.
- Измерить текущие memory flows на disposable DB; добавить tenancy/authz integration tests.

### Этап B — Сформулировать целевой MVP (не весь список)

Выбрать один основной сценарий, например: «пользователь создаёт чат, выбирает поддержанную модель, прикрепляет документ, получает ответ со ссылками на источник, может сохранить/удалить выбранное воспоминание». До разработки зафиксировать:

- conversation/message ownership и retention;
- как instance/memory подключается к чату и включается ли автоматически;
- streaming/cancel/retry/edit semantics;
- provider/model capability contract и budget;
- citation provenance и формат файла;
- UI state, API schema и acceptance tests.

### Этап C — Общие foundations по мере появления реальных use cases

- Workspace/organization ownership и RBAC до shared project memory.
- Worker/job state machine до agent automation и scheduled research.
- Document extractor interface до PDF/OCR/XLSX/PPTX; каждый parser — отдельные limits/tests.
- Provider registry/cost metadata до model catalog/router.
- Audit/entitlements/billing semantics до commercial/enterprise controls.

### Этап D — Расширять вертикальными slices

Каждый slice включает UI → API → persistence → authorization → error/retry → telemetry → tests → docs. Примеры: chat + one provider; document upload + one supported PDF path; workspace + member invitation; one safe integration; one bounded agent tool. Сначала один качественный путь, потом абстракция/масштабирование по доказанной потребности.

### Этап E — Только затем экосистема и enterprise

Marketplace, multi-agent autonomy, MCP federation, Python/data sandbox, широкие connectors, video, air-gap и white label запускать как отдельные программы после зрелости permission, jobs, governance и support.

## 8. Практические правила против конфликтов

1. **Единый словарь и owner model:** `user`, `workspace/org`, `project`, `conversation`, `agent`, `memory instance`, `document`, `run/job` не должны подменять друг друга.
2. **Одна capability — один владелец контракта:** backend/API, schema, frontend и operations co-own requirements, но назначен один accountable owner.
3. **ADR перед изменением фундаментальной модели:** tenancy, layer reuse, vector model, job execution, chat schema, billing semantics.
4. **Expand-contract migrations:** сначала добавить nullable/new structures и dual-read/write, мигрировать данные, перевести consumers, затем удалить legacy. Не выполнять destructive schema changes в том же релизе, где появляется новая функция.
5. **Стабильные API contracts:** OpenAPI/versioning и contract tests; UI/API/types не меняются несогласованно.
6. **Backward-compatible rollout:** feature flag включает только уже работающий и сервером проверяемый путь; текущий JSON `feature_flags` пока не является таким механизмом.
7. **Definition of Done:** feature работает с реальными data/API, проверяет права, имеет failure behavior, audit/telemetry, migration, unit/integration/E2E tests и точное описание готовности.
8. **Ограничить WIP:** не разрабатывать десять новых доменов до стабилизации общих контрактов; отдельные рабочие ветки не должны независимо изобретать tenants/jobs/providers.
9. **Runtime validation:** migration на disposable DB, cross-tenant negative tests, provider mocks, worker crash/retry tests и browser E2E до production rollout.
10. **Разделять shipped/demo/planned:** числовой KPI должен ссылаться на producer/время обновления; отсутствие данных не маскировать нулём или константой.

## 9. Итоговое мнение

Список полезен как **визионная карта**, но пока не готов как backlog: 294 пункта не имеют равного масштаба, acceptance criteria и dependency order. Часть статусов нуждается в перепроверке: DOCX и admin promo endpoints уже частично существуют; напротив, Self-editing, полноценная агентная настройка, платёжный процессинг, LLM cost analytics, feature availability, profile/session management и corporate controls существенно менее готовы, чем можно понять из формулировок.

Масштабная доработка возможна без rewrite и без отказа от текущих инвестиций, если сохранять совместимость с существующим API и переносить систему небольшими вертикальными этапами. **Нельзя обещать отсутствие конфликтов**: самые крупные будут на ownership/tenancy, повторном использовании memory layers, chat runtime, embedding dimensions, background jobs, policy/flags и billing. Они управляемы через предварительные ADR, согласованную схему, migrations expand-contract, API contracts, тестирование tenancy и одного ответственного владельца для платформенных границ.

Моё мнение: не начинать сразу с MCP, marketplace, автономных агентов или всего списка P0. Сначала выбрать один измеримый продуктовый сценарий и закрыть платформенные риски/достоверность текущих функций; затем построить минимальный chat + memory slice. Если он подтвердит ценность, на его реальных требованиях проектировать workspace, providers, jobs и enterprise. Так можно получить полезный продукт раньше и снизить цену будущих переделок.

## 10. Источники оценки

- `MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md` — исходный список (неотслеживаемый входной файл; содержание не изменялось).
- `docs/audit/mnemoniqa-platform-assessment/README.md` — индекс и общий статус аудита.
- `docs/audit/mnemoniqa-platform-assessment/02-product-capabilities.md` — функциональная зрелость.
- `docs/audit/mnemoniqa-platform-assessment/07-api-catalog.md` — backend route groups.
- `docs/audit/mnemoniqa-platform-assessment/08-data-and-migrations.md` — data model/schema.
- `docs/audit/mnemoniqa-platform-assessment/15-agents.md` — Agent runtime границы.
- `docs/audit/mnemoniqa-platform-assessment/16-file-ingestion.md` — file formats/jobs/parser.
- `docs/audit/mnemoniqa-platform-assessment/17-llm-and-byok.md` — provider/BYOK risks.
- `docs/audit/mnemoniqa-platform-assessment/18-billing.md` — token ledger/payment limits.
- `docs/audit/mnemoniqa-platform-assessment/19-identity-and-auth.md` — auth/roles/session scope.
- `docs/audit/mnemoniqa-platform-assessment/20-security-findings.md` — static security findings.
- `docs/audit/mnemoniqa-platform-assessment/23-reliability-background-work.md` — queues/retries.
- `docs/audit/mnemoniqa-platform-assessment/26-ux-and-maturity.md` — UI placeholders and mismatches.
- `docs/audit/mnemoniqa-platform-assessment/28-risk-register.md` и `29-recommendations.md` — риски и порядок работ.

**Ограничение:** Git revision не изменялась; прямые runtime сценарии, внешние провайдеры, production DB и CI для этой оценки не запускались. Присвоенные здесь статусы — статическое сопоставление, а не сертификация функции.