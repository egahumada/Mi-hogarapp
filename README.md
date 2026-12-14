# Mi Hogar — Etapa 2: Sincronización Familiar con Supabase

Aplicación web progresiva (PWA) móvil-primaria para organizar las compras del hogar, controlar el presupuesto mensual en pesos chilenos (**CLP**), guardar historial mensual y compartir el hogar familiar en tiempo real entre múltiples teléfonos.

- **Aplicación publicada (GitHub Pages):** https://egahumada.github.io/Mi-hogarapp/
- **Repositorio:** https://github.com/egahumada/Mi-hogarapp

## Funcionalidades implementadas

### Etapa 1 (Modo local y base de la app)
- **Inicio**: dinero disponible, presupuesto mensual, gastos reales, saldo proyectado y resumen por las 5 categorías (`Despensa`, `Carnes`, `Aseo del hogar`, `Ropa`, `Cuidado personal`).
- **Compras**: crear, editar, eliminar, buscar y filtrar productos con cantidad, unidad, precio estimado y precio real al comprar sin duplicación de gastos.
- **Presupuesto**: presupuesto mensual total y topes por categoría en CLP.
- **Historial**: registro mensual, cierre de cortes mensuales y copia de listas de meses anteriores.
- **Ajustes**: respaldo/restauración JSON, tema claro/oscuro/automático e instalación PWA en iPhone y Android.

### Etapa 2 (Sincronización familiar multiusuario)
- **Autenticación con Supabase Auth**: registro, inicio de sesión, cierre de sesión, recuperación de contraseña, persistencia de sesión y mensajes claros en español.
- **Hogares compartidos y roles**: creación de hogares, soporte para pertenecer a múltiples hogares, vista de creador e integrantes, roles `Administrador` e `Integrante`.
- **Invitaciones seguras**: generación de tokens criptográficos con vencimiento, validación de correo/estado/expiración en PostgreSQL, revocación y enlace compartible (`?invite=<token>`).
- **Seguridad RLS en PostgreSQL**: aislamiento completo por `household_id` y validación de permisos administrativos en servidor.
- **Sincronización en tiempo real**: suscripción WebSocket a **Supabase Realtime** para listas, presupuestos, productos e historial sin recargar la página.
- **Modo offline y resolución de conflictos**: cola persistente `sync_queue` en **IndexedDB** con coalescencia de operaciones, sincronización automática al reconectar y notificación explícita si ocurren conflictos concurrentes.
- **Migración segura e idempotente**: detección de datos locales previos de Etapa 1, respaldo preventivo, importación verificada y sin duplicados al hogar compartido.

## Arquitectura del proyecto

```text
├── index.html                  # Shell PWA móvil-primaria
├── manifest.json               # Manifiesto instalable iOS/Android
├── sw.js                       # Service Worker offline
├── src/
│   ├── config.example.js       # Plantilla de variables públicas Supabase
│   ├── config.js               # Cargador de SUPABASE_URL y SUPABASE_ANON_KEY
│   ├── main.js                 # Orquestador de vistas, auth, sync y ciclo de vida
│   ├── domain/                 # Lógica pura (CLP, fechas, cálculos, filtros)
│   ├── data/
│   │   ├── indexeddb-adapter.js     # Persistencia local + sync_queue + sync_meta
│   │   ├── supabase-client.js       # Cliente Auth + REST + RPC
│   │   ├── household-service.js     # Hogares, integrantes e invitaciones
│   │   ├── supabase-cloud-store.js  # CRUD tablas compartidas
│   │   ├── supabase-realtime.js     # Suscripción WebSocket Realtime
│   │   ├── sync-engine.js           # Cola offline, reconexión y conflictos
│   │   ├── migration.js             # Migración idempotente local -> nube
│   │   └── repository.js            # MiHogarRepository
│   └── ui/                     # Vistas Inicio, Compras, Presupuesto, Historial, Ajustes y modales
├── supabase/
│   ├── schema.sql              # Tablas, índices, triggers, RPCs, RLS y Realtime
│   ├── rls_tests.sql           # Script SQL verificable para probar políticas RLS
│   └── functions/
│       └── send-invitation/    # Edge Function opcional para envío real de correos
└── tests/
    ├── domain.test.mjs         # Pruebas unitarias Etapa 1
    ├── stage2_phase*.test.mjs  # Pruebas unitarias y de integración Etapa 2
    ├── mock-supabase-server.mjs# Servidor HTTP+WS de prueba con RLS simulado
    ├── e2e.mjs                 # Pruebas E2E Etapa 1 (Chrome Android + WebKit iPhone)
    └── e2e_stage2.mjs          # Pruebas E2E Etapa 2 escenarios A-J
```

## Configuración de Supabase (pasos manuales)

1. **Crear proyecto en Supabase** (https://supabase.com).
2. **Ejecutar el esquema SQL**:
   - Abre **SQL Editor** en tu proyecto Supabase.
   - Copia y ejecuta el contenido completo de [`supabase/schema.sql`](supabase/schema.sql).
   - Opcionalmente ejecuta [`supabase/rls_tests.sql`](supabase/rls_tests.sql) (incluye `ROLLBACK`) para verificar las políticas RLS en PostgreSQL.
3. **Configurar Supabase Auth**:
   - En **Authentication → URL Configuration**, agrega `https://egahumada.github.io/Mi-hogarapp/` en **Site URL** y **Redirect URLs** (para recuperación de contraseña y confirmación de correo).
   - En **Authentication → Providers → Email**, habilita correo y contraseña.
4. **Conectar la aplicación**:
   - Copia `SUPABASE_URL` y `SUPABASE_ANON_KEY` (clave pública `anon`, **nunca** `service_role`) desde **Project Settings → API**.
   - Puedes configurarlas en [`src/config.js`](src/config.js) antes de hacer push a GitHub Pages, o ingresarlas directamente en la app desde **Ajustes → Conectar Supabase**.
5. **Envío de correos de invitación (opcional — backend adicional)**:
   - GitHub Pages es un hosting estático y no puede guardar secretos SMTP/API.
   - Sin correo configurado, la app genera el enlace/código seguro de invitación para compartir por WhatsApp o correo personal, e informa honestamente que no se envió correo automático.
   - Para envío automático desde servidor, despliega la Edge Function [`supabase/functions/send-invitation/index.ts`](supabase/functions/send-invitation/index.ts):
     ```bash
     supabase functions deploy send-invitation
     supabase secrets set RESEND_API_KEY=re_tu_api_key INVITE_FROM_EMAIL="Mi Hogar <no-reply@tudominio.cl>"
     ```

## Ejecución local y pruebas

```bash
# Servir localmente
python -m http.server 8080

# Pruebas unitarias y de integración (Etapa 1 y Etapa 2)
node --test tests/domain.test.mjs tests/stage2_phase1.test.mjs tests/stage2_phase2.test.mjs tests/stage2_phase3.test.mjs tests/stage2_phase4.test.mjs

# Pruebas E2E Etapa 1 (Android Chrome + iPhone WebKit)
node tests/e2e.mjs

# Pruebas E2E Etapa 2 (Escenarios A-J multiusuario, offline, RLS y migración)
node tests/e2e_stage2.mjs
```
