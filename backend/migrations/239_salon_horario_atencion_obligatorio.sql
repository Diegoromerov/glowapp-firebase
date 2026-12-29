-- Fase 2 · T2.1 — `salones.horario_atencion` pasa a ser OBLIGATORIO (D10.1).
--
-- 1) Backfill de salones con horario_atencion NULL:
--    · si el dueño tiene `perfiles_prestador.weekly_schedule` válido → se copia
--      convertido al formato de salón ({open,start,end} por día);
--    · si no → default acordado L–S 08:00–18:00, domingo cerrado.
-- 2) Default en la columna + NOT NULL para que ningún salón quede sin horario.
--
-- Idempotente: solo toca filas con horario_atencion IS NULL.

DO $$
DECLARE
  r RECORD;
  ws JSONB;
  horario JSONB;
  out_days JSONB;
  dia TEXT;
  day JSONB;
  inicio INT;
  fin INT;
  dias TEXT[] := ARRAY['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
  default_h JSONB := '{
    "lunes":     {"open": true,  "start": "08:00", "end": "18:00"},
    "martes":    {"open": true,  "start": "08:00", "end": "18:00"},
    "miercoles": {"open": true,  "start": "08:00", "end": "18:00"},
    "jueves":    {"open": true,  "start": "08:00", "end": "18:00"},
    "viernes":   {"open": true,  "start": "08:00", "end": "18:00"},
    "sabado":    {"open": true,  "start": "08:00", "end": "18:00"},
    "domingo":   {"open": false}
  }'::jsonb;
BEGIN
  FOR r IN SELECT s.id, s.id_dueno FROM public.salones s WHERE s.horario_atencion IS NULL LOOP
    horario := NULL;
    ws := NULL;
    IF r.id_dueno IS NOT NULL THEN
      SELECT p.weekly_schedule INTO ws FROM public.perfiles_prestador p WHERE p.id = r.id_dueno;
    END IF;

    IF ws IS NOT NULL AND jsonb_typeof(ws) = 'object' THEN
      out_days := '{}'::jsonb;
      FOREACH dia IN ARRAY dias LOOP
        day := ws -> dia;
        inicio := NULL;
        fin := NULL;
        IF day IS NOT NULL AND jsonb_typeof(day) = 'object'
           AND COALESCE((day->>'activo')::boolean, false) = true
           AND (day->>'inicio') ~ '^[0-9]{1,2}$'
           AND (day->>'fin') ~ '^[0-9]{1,2}$' THEN
          inicio := (day->>'inicio')::int;
          fin := (day->>'fin')::int;
        END IF;
        IF inicio IS NOT NULL AND fin IS NOT NULL AND inicio >= 0 AND fin <= 24 AND fin > inicio THEN
          out_days := out_days || jsonb_build_object(dia, jsonb_build_object(
            'open', true,
            'start', lpad(inicio::text, 2, '0') || ':00',
            'end', lpad(fin::text, 2, '0') || ':00'
          ));
        ELSE
          out_days := out_days || jsonb_build_object(dia, jsonb_build_object('open', false));
        END IF;
      END LOOP;
      IF EXISTS (
        SELECT 1 FROM jsonb_each(out_days) e WHERE COALESCE((e.value->>'open')::boolean, false) = true
      ) THEN
        horario := out_days;
      END IF;
    END IF;

    IF horario IS NULL THEN
      horario := default_h;
    END IF;

    UPDATE public.salones
       SET horario_atencion = horario
     WHERE id = r.id
       AND horario_atencion IS NULL;
  END LOOP;
END $$;

ALTER TABLE public.salones
  ALTER COLUMN horario_atencion SET DEFAULT '{
    "lunes":     {"open": true,  "start": "08:00", "end": "18:00"},
    "martes":    {"open": true,  "start": "08:00", "end": "18:00"},
    "miercoles": {"open": true,  "start": "08:00", "end": "18:00"},
    "jueves":    {"open": true,  "start": "08:00", "end": "18:00"},
    "viernes":   {"open": true,  "start": "08:00", "end": "18:00"},
    "sabado":    {"open": true,  "start": "08:00", "end": "18:00"},
    "domingo":   {"open": false}
  }'::jsonb;

ALTER TABLE public.salones ALTER COLUMN horario_atencion SET NOT NULL;
