# 18 — Billing и usage

## Фактическая модель

Миграция `00003_billing.sql` задаёт plans, token packages, subscriptions, payments, token balances; последующие миграции добавляют usage events. Billing service проверяет/списывает token buckets, создаёт welcome subscription и ведёт usage ledger. Admin API позволяет изменять планы/пакеты, назначать план, grant tokens и записывать manual payment.

Handler `PurchasePackage` помечает self-serve как MVP: вызов `PurchaseTokenPackage` завершает покупку/зачисляет bucket без внешнего PSP. Статусы payment и price metadata — внутренняя модель, не доказательство принятого платежа.

## Ограничения и риски

- Нет найденного PSP/webhook reconciliation provider, invoice/tax/chargeback flow.
- Токены — внутренний usage accounting; точность token estimation, provider usage vs charge, refund/consistency не измерялись.
- DB writes/consumption и memory side effects местами компенсируются отдельным delete, а не одной транзакцией с биллингом.
- BYOK/demo ветки могут записывать нулевой usage/debit; policy должна быть явной.
- Dashboard estimates, например wizard cost/query, не следует считать динамическим quote без основанного расчёта.

## Рекомендации

До коммерческого запуска определить источник истины для денежных платежей, идемпотентность операций, reconciliation, audit immutability, округление валют и атомарность usage+data writes. Отдельно обозначать internal credits и фактические платежи.