# 26 — UX и зрелость интерфейса

## Наблюдаемая структура

38 Next.js App Router pages покрывают auth, instances, agents, billing, API keys, file/tasks, webhook, LLM settings, docs и superadmin. Для memory types есть специализированные panels.

## Честные пустые состояния

Некоторые экраны явно говорят о незавершённой реализации: Core memory viewer «will appear here», Reflective patterns/tensions/action log не stored/available, Episodic batch decay недоступен, Worker queues API не exposed. Это помогает отличать пустые данные от продукта.

## Риск misleading UI

- Agent pages демонстрируют статические массивы/числа либо hard-coded demo statistics (см. `frontend/src/app/agents/[id]/page.tsx` и связанные компоненты): это не пользовательская telemetry.
- Wizard toggles/поля для synthesis, merge стратегии, cross-layer contradiction detection и self-editing не имеют сопоставимого backend handler contract в исследованном API.
- Wizard показывает фиксированную оценку ~$0.04/query; это не динамический price quote.
- RAG topics визуально описываются как hierarchical clusters, в то время как backend создаёт document proxy per source.
- KPI с estimated/default values (episodic coverage/anchored/history, reflective counters) требуют labels/data provenance.
- Superadmin flags UI выглядит управляющим функциональностью, но backend только хранит JSON.

## Рекомендации

Каждому KPI — источник, update time и unavailable state; удалить demo данные из production route. Настройки показывать только если server принимает, сохраняет и применяет. Маркировать preview estimates и planned capability. Добавить accessible keyboard/screenreader и responsive E2E review; он в этом аудите не выполнялся.