-- 215: Agregar event types de exportación a biometric_consent_audit
-- Permite auditar solicitudes y completaciones de exportación de datos (Ley 1581 Art. 15)

BEGIN;

-- Eliminar constraint existente
ALTER TABLE biometric_consent_audit
  DROP CONSTRAINT IF EXISTS biometric_consent_audit_event_type_check;

-- Crear constraint actualizada con nuevos event types
ALTER TABLE biometric_consent_audit
  ADD CONSTRAINT biometric_consent_audit_event_type_check
  CHECK (event_type IN (
    'GRANTED', 'REVOKED', 'AMENDED', 'CONSENT_RECORD_DELETED',
    'SUPPRESSION_REQUESTED', 'SUPPRESSION_COMPLETED', 'SUPPRESSION_FAILED',
    'EXPORT_REQUESTED', 'EXPORT_COMPLETED'
  ));

COMMIT;
