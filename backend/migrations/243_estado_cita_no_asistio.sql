-- 243_estado_cita_no_asistio.sql
-- El flujo de "no asistió" (Fase 1 · D11.2) marca bookings.estado = 'NO_ASISTIO',
-- pero la migración 238 asumió que bookings.estado era texto libre. En
-- producción es el enum `estado_cita`, que no incluía ese valor: marcar no
-- asistió fallaba con "invalid input value for enum estado_cita". Se agrega el
-- valor al enum (idempotente).

ALTER TYPE public.estado_cita ADD VALUE IF NOT EXISTS 'NO_ASISTIO';
