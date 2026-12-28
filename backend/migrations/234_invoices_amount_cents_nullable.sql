-- La tabla invoices nació en 111 con amount_cents NOT NULL; 110 le agregó
-- subtotal/tax/total/amount_paid y el código de facturación (invoiceService.js)
-- inserta esos importes, no amount_cents. Al conciliar el primer cobro SaaS
-- Wompi el webhook falló con: null value in column "amount_cents" of relation
-- "invoices" violates not-null constraint. La columna queda nullable (legada,
-- nadie la lee); el importe vigente es total/amount_paid.
ALTER TABLE public.invoices ALTER COLUMN amount_cents DROP NOT NULL;
