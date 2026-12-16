-- `bookings.provider_id` identifica al usuario que atiende la cita.
-- En el flujo de reserva de salón lo atiende cualquier profesional elegible
-- del salón (dueño SaaS o miembro del equipo), que puede no tener un perfil
-- individual en `perfiles_prestador`. La FK histórica de init.sql apuntaba a
-- esa tabla y bloqueaba la creación de la cita (23503
-- bookings_provider_id_fkey). Mismo arreglo ya aplicado a services.provider_id
-- en 199_service_provider_user_reference.sql.
BEGIN;

ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_provider_id_fkey;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_provider_id_fkey
  FOREIGN KEY (provider_id) REFERENCES usuarios(id)
  ON DELETE RESTRICT NOT VALID;

ALTER TABLE bookings
  VALIDATE CONSTRAINT bookings_provider_id_fkey;

COMMENT ON COLUMN bookings.provider_id IS
  'Usuario que atiende la cita; puede ser prestador individual, dueño SaaS de un salón o miembro del equipo del salón.';

COMMIT;
