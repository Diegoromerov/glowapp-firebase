# INFORME DE REVISIÓN DE RAMAS — GLOWAPP-FIREBASE
**Para IA de soporte — Replicar análisis completo**

---

## CONTEXTO DEL PROYECTO

- **Repo principal**: `glowapp-firebase` (monorepo melos: apps/glow_client, apps/glow_provider, packages/glow_core, backend/)
- **Producción**: `origin/main` → Railway `glowapp-api-production.up.railway.app`
- **Fase actual**: Backend Fase 4 (15%) → Fase 5 operacional
- **Rama exclusiva de trabajo**: `feat/split-client-provider-apps` (ya completada, mergeada)
- **Regla**: Commits atómicos ff-only, no tocar main hasta fase autorizada

---

## PASOS PARA REPLICAR EL ANÁLISIS

### 1. Descubrir repos locales en disco C
```bash
find /c/Users -maxdepth 3 -name ".git" -type d 2>/dev/null
```
**Resultado esperado**: 8 repos (glowapp-firebase, glowapp-split, 3x belleza-app-admin-source*, glowapp-clean, belleza-app-audit, deepseek-harness)

### 2. En repo principal (glowapp-firebase), listar ramas con upstream
```bash
cd /c/Users/Compu\ casa/glowapp-firebase
git fetch -p
git branch -vv
```

### 3. Identificar ramas mergeadas en origin/main (candidatas a borrar local)
```bash
git branch --merged origin/main
git branch -r --merged origin/main
```

### 4. Detectar ramas con upstream `gone` (ya borradas en GitHub)
```bash
git branch -vv | grep -i "gone"
```

### 5. Para cada rama local NO mergeada: verificar si sus cambios ya están en origin/main
```bash
# Para cada rama en git branch --format='%(refname:short)':
git merge-base --is-ancestor <rama> origin/main && echo "YA EN MAIN" || echo "PENDIENTE"
# Detalle de archivos modificados:
git diff --name-only origin/main...<rama>
```

### 6. Obtener fecha del último commit de cada rama pendiente
```bash
git log -1 --format="%ci %h %s" <rama>
```

### 7. Verificar worktrees activos (no borrar sus ramas)
```bash
git worktree list
```

---

## HALLAZGOS YA OBTENIDOS (para validación cruzada)

### Repos archivados — ELIMINADOS ✅
- `belleza-app-admin-source` / `...-clone` / `...-full` (split completado en glowapp-firebase)
- `glowapp-clean` (repo pruebas viejo)
- `belleza-app-audit` (archivado)

### Ramas locales borradas ✅
- `feat/iva-prestador-revision` (merged)
- `fix/booking-services-404` (merged)
- `fix/migration-chain-rls` (merged)
- `feat/admin-panel` (upstream gone + worktree removido forced)

### Ramas ACTIVAS en glowapp-firebase (17 pendientes + 2 en main)

| Rama | Último commit | Fecha | En origin/main? | Archivos diff |
|------|---------------|-------|-----------------|---------------|
| codex/fix-admin-rut-modal | 6704ed65 | 2026-11-18 11:23 | NO | 4601 (ruido work/) |
| codex/fix-google-rut-tenant | bda63507 | 2026-11-02 | **SÍ** | 0 |
| codex/remove-home-aura-button | f6fa87a5 | 2026-11-08 08:14 | **SÍ** | 0 |
| feat/correcciones-cliente-2026-11-09 | 8bf10e8c | 2026-11-09 15:21 | NO | 46 |
| feat/home-exploracion-sin-auth | 9af8c041 | 2026-11-09 09:20 | NO | 16 |
| fix/acceso-continuar-google | 7295d8b6 | 2026-11-09 10:47 | NO | 3 |
| fix/acceso-cta-google | ddfd59aa | 2026-11-09 10:56 | NO | 2 |
| fix/admin-login-rls | bfadefcc | 2026-11-09 16:12 | NO | 2 (worktree) |
| fix/arranque-dueno-unico | d8945c38 | 2026-11-13 22:43 | NO | 5 |
| fix/auditoria-cliente | 172739d5 | 2026-11-02 11:57 | NO | 19 |
| fix/aura-categoria-servicios | d3a482db | 2026-11-08 19:58 | NO | 4 |
| fix/entrypoint-url-rewrite | 707a5268 | 2026-11-03 01:43 | NO | 8 |
| fix/home-arranque-sin-login | a9ccc807 | 2026-11-09 10:24 | NO | 2 |
| fix/migration-135-horario-prestador | eb327bf7 | 2026-11-08 19:22 | NO | 3 |
| fix/no-demo-tenant-seed | 280966cd | 2026-11-09 16:29 | NO | 1 (worktree) |
| fix/rls-public-catalog-and-auth | f986d702 | 2026-11-03 03:32 | NO | 11 |
| fix/services-uuid-contract | c7384b99 | 2026-11-09 09:30 | NO | 5 |
| fix/sesion-en-memoria | 1930308c | 2026-11-09 09:23 | NO | 8 |
| main | 19e459fa | - | **SÍ** (behind 1) | 0 |
| staging | 6aa0c7c6 | - | **SÍ** | 0 |

### Worktrees activos (NO borrar ramas asociadas)
- `fix/admin-login-rls` → `C:/Users/Compu casa/glowapp-admin-login-rls`
- `fix/no-demo-tenant-seed` → `C:/Users/Compu casa/glowapp-no-demo-tenant`
- Otros detached: `C:/glow/repo`, `C:/tmp/stg-wt`, `C:/Users/Compu casa/glowapp-t4-verify`

---

## CLASIFICACIÓN PARA PRODUCCIÓN (origin/main)

### 🔴 CRÍTICOS — Infraestructura backend, bloquean Fase 4/5
1. `fix/entrypoint-url-rewrite` — entrypoint PG + rol runtime
2. `fix/rls-public-catalog-and-auth` — RLS catálogo público + auth + CI
3. `fix/services-uuid-contract` — services.id producción (mig 136)
4. `fix/migration-135-horario-prestador` — migración faltante en cadena
5. `fix/no-demo-tenant-seed` — limpieza demo tenant (mig 057)
6. `codex/fix-admin-rut-modal` — adminRoutes tenant_id filter (solo `backend/src/routes/adminRoutes.js` real)

### 🟠 ALTA PRIORIDAD — Bugs cliente usuarios reales
1. `fix/auditoria-cliente` — dirección no avisa/ciérrala, onboarding, Wompi, AndroidManifest
2. `fix/arranque-dueno-unico` — deep links, forgot password, arranque único
3. `feat/home-exploracion-sin-auth` — auth_gate, session cache, flujo auth completo
4. `fix/acceso-continuar-google` — CTA "Continuar con Google" (conversión)
5. `fix/home-arranque-sin-login` — home no login en deep links

### 🟡 MEDIA — Features auditadas/listas
1. `feat/correcciones-cliente-2026-11-09` — 46 archivos booking/chat/OTP/store + docs F9.1
2. `fix/aura-categoria-servicios` — agentes leen services.category

### ⚪ BAJA / DUPLICADO — No mergear por separado
- `fix/sesion-en-memoria` → **duplicado** de `feat/home-exploracion-sin-auth`
- `fix/acceso-cta-google` → **subconjunto** de `fix/acceso-continuar-google`
- `codex/remove-home-aura-button` → **ya en origin/main**

---

## ORDEN DE MERGE SUGERIDO

```bash
# 1. CRÍTICOS (PRs atómicos backend)
fix/entrypoint-url-rewrite
fix/rls-public-catalog-and-auth
fix/services-uuid-contract
fix/migration-135-horario-prestador
fix/no-demo-tenant-seed
codex/fix-admin-rut-modal  (solo backend/src/routes/adminRoutes.js)

# 2. ALTA (cliente)
fix/auditoria-cliente
fix/arranque-dueno-unico
feat/home-exploracion-sin-auth  (absorbe fix/sesion-en-memoria)
fix/acceso-continuar-google     (absorbe fix/acceso-cta-google)
fix/home-arranque-sin-login

# 3. MEDIA
feat/correcciones-cliente-2026-11-09
fix/aura-categoria-servicios
```

---

## COMANDOS DE VERIFICACIÓN RÁPIDA PARA LA IA

```bash
# Verificar que main local está sincronizado
cd /c/Users/Compu\ casa/glowapp-firebase && git status

# Confirmar que origin/main tiene los fixes críticos ya aplicados
git log --oneline origin/main -5

# Verificar worktrees antes de borrar cualquier rama
git worktree list

# Ver diff real de una rama (filtrar ruido work/)
git diff --name-only origin/main...codex/fix-admin-rut-modal | grep -v "^work/" | grep -v "chrome-tmp"
```

---

## NOTAS IMPORTANTES PARA LA IA

1. **`codex/fix-admin-rut-modal`** tiene 4601 archivos en diff — 99% basura en `work/` y `chrome-tmp/`. El fix real es **1 archivo**: `backend/src/routes/adminRoutes.js`

2. **Duplicados funcionales confirmados**:
   - `feat/home-exploracion-sin-auth` ≈ `fix/sesion-en-memoria` (mismos archivos: auth_gate, session_cache, auth_service)
   - `fix/acceso-continuar-google` ⊃ `fix/acceso-cta-google` (ambos tocan auth_gate)

3. **Producción = Railway desde origin/main** — solo lo que esté en `origin/main` está en prod

4. **Regla de autorización**: Cualquier acción de merge/borrar requiere `AUTORIZACIÓN EXPLÍCITA DEL DIRECTOR — F7.006-[FASE]`

5. **Rama `main` local está 1 commit behind origin/main** — hacer `git pull` antes de cualquier operación

---

## ARCHIVOS CLAVE DEL REPO (para contexto)
- `PENDIENTES.md` (backlog vivo en glowapp-split/)
- `backend/migrations/REGISTRY.md` (cadena migraciones)
- `docs/decisions/D-GL-*.md` (decisiones arquitectura)
- `.github/workflows/backend-ci.yml` (CI backend)

---

**Fin del informe — La IA de soporte debe replicar pasos 1-7 y validar hallazgos contra esta tabla.**