# Mi Hogar — Etapa 3: Comparador de Precios (Líder y Tottus) + Sincronización Familiar

Aplicación web progresiva (PWA) móvil-primaria para organizar las compras del hogar, comparar precios reales entre **Líder Chile** y **Tottus Chile**, controlar el presupuesto mensual en pesos chilenos (**CLP**), guardar historial mensual y compartir el hogar familiar en tiempo real entre múltiples teléfonos.

- **Aplicación publicada (GitHub Pages):** https://egahumada.github.io/Mi-hogarapp/
- **Repositorio:** https://github.com/egahumada/Mi-hogarapp

## Funcionalidades implementadas

### Etapa 1 (Modo local y base de la app)
- **Inicio**: dinero disponible, presupuesto mensual, gastos reales, saldo proyectado y resumen por las 5 categorías (`Despensa`, `Carnes`, `Aseo del hogar`, `Feria y Verduras`, `Cuidado personal`).
- **Compras**: crear, editar, eliminar, buscar y filtrar productos con cantidad entera, unidad, precio estimado y precio real al comprar sin duplicación de gastos.
- **Presupuesto**: presupuesto mensual total y topes por categoría en CLP.
- **Historial**: registro mensual, cierre de cortes mensuales y copia de listas de meses anteriores.
- **Ajustes**: respaldo/restauración JSON, tema claro/oscuro/automático e instalación PWA en iPhone y Android.

### Etapa 2 (Sincronización familiar multiusuario)
- **Autenticación con Supabase Auth**: registro, inicio de sesión, cierre de sesión, recuperación de contraseña, persistencia de sesión y mensajes claros en español.
- **Hogares compartidos y roles**: creación de hogares, soporte para pertenecer a múltiples hogares, eliminación controlada por administradores, vista de creador e integrantes, roles `Administrador` e `Integrante`.
- **Invitaciones seguras**: generación de tokens criptográficos con vencimiento, validación de correo/estado/expiración en PostgreSQL, revocación y enlace compartible (`?invite=<token>`).
- **Seguridad RLS en PostgreSQL**: aislamiento completo por `household_id` y validación de permisos administrativos en servidor.
- **Sincronización en tiempo real**: suscripción WebSocket a **Supabase Realtime** para listas, presupuestos, productos e historial sin recargar la página.
- **Modo offline y resolución de conflictos**: cola persistente `sync_queue` en **IndexedDB** con coalescencia de operaciones, sincronización automática al reconectar y notificación explícita si ocurren conflictos concurrentes.
- **Migración segura e idempotente**: detección de datos locales previos de Etapa 1, respaldo preventivo, importación verificada y sin duplicados al hogar compartido.

### Etapa 3 (Comparador de precios Líder Chile vs Tottus Chile)
- **Sección Comparador**: búsqueda de productos por nombre, marca, categoría, formato/contenido o código de barras en **Líder Chile** y **Tottus Chile**.
- **Comparación inteligente y normalización**: cálculo automático de precio normalizado por kilogramo (`kg`), litro (`L`) o unidad (`un`) para no comparar tamaños distintos de forma engañosa, destacando supermercado más barato, diferencia, ahorro potencial y productos sin coincidencia o con formatos incompatibles.
- **Integración con Compras (`Comparar precios`)**: compara automáticamente los productos de la lista mensual activa y calcula el total comprando todo en Líder, todo en Tottus, la compra mixta óptima y el ahorro potencial.
- **Trazabilidad y vigencia de precios**: cada oferta muestra fecha y hora de consulta, fuente de información, canal (`Online` / `Presencial`), tipo (`Normal`, `Oferta`, `Clientes / Tarjeta`), condiciones, enlace al producto cuando existe y alerta si el precio tiene más de 14 días.
- **Fuentes reales conectadas y política de cumplimiento**:
  - **Open Prices (Open Food Facts)**: API pública autorizada (`prices.openfoodfacts.org/api/v1`) con precios reales en CLP asociados a locales Líder y Tottus en Chile, más metadatos por código de barras.
  - **Catálogo familiar verificado en Supabase** (`catalog_products`, `product_prices`, `price_history`): registro colaborativo dentro del hogar de precios reales observados en tienda o web oficial con historial temporal y RLS.
  - **Conector oficial/partner preparado (`supabase/functions/fetch-supermarket-prices`)**: plantilla segura del lado servidor marcada como `pending_authorized_source` mientras Líder y Tottus no dispongan de API pública de precios al consumidor (no se realiza scraping no autorizado ni se inventan precios).

### Etapa 4 (Despensa inteligente, Escáner de boletas y Feria y Verduras)
- **Sección Despensa**: inventario familiar sincronizado con 8 categorías (`Frutas y verduras`, `Carnes`, `Lácteos`, `Despensa`, `Congelados`, `Bebidas`, `Aseo`, `Otros`), control de cantidades (`−` / `+`), fechas de vencimiento con alertas tempranas, detección de productos agotados/poco stock, reposición directa a `Compras` y aviso de duplicados al comprar productos ya disponibles en casa.
- **Escáner de boletas (`Escanear boleta`)**: captura desde cámara o imagen con OCR gratuito client-side (**Tesseract.js**) + preprocesamiento en canvas y parser para boletas chilenas (**Líder**, **Tottus** y otros supermercados). Incluye revisión y edición manual obligatoria antes de guardar, actualización de precios reales en el mes activo, historial de boletas y opción explícita de sumar al inventario de `Despensa`.
- **Reemplazo de `Ropa` por `Feria y Verduras`**: integrado en Compras, Presupuestos, Historial, Estadísticas, Comparador y Escáner de boletas, con migración segura e idempotente de registros históricos sin pérdida de montos ni conteos.

### Etapa 5 (Ampliación del Comparador Inteligente Multifuente)
- **Sistema de 5 prioridades con conectores independientes**:
  1. **Coincidencia exacta** en Líder y Tottus (código de barras, marca y formato normalizado).
  2. **Otras tiendas chilenas** en fuentes públicas autorizadas y registros del hogar (Jumbo, Santa Isabel, Unimarc, aCuenta, sin mezclarlas con Líder/Tottus).
  3. **Productos equivalentes** (alternativas de distinta marca o formato normalizado por kg, L o unidad).
  4. **Referencias públicas ODEPA (`datos.odepa.gob.cl`) y SERNAC**: promedios regionales reales de **Ferias libres** y **Supermercados** (min, max y promedio semanal por región), además de transparencia sobre SERNAC (sin API pública por producto).
  5. **Historial del hogar y aprendizaje automático**: último precio pagado en boletas/compras anteriores, comercio, fecha y variación porcentual respecto a compras previas.
- **Especial Feria y Verduras**: comparación directa por kilo entre **Ferias libres (ODEPA)**, **Supermercados** e **Historial del hogar**.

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
│   ├── comparator/             # Normalización, motor de comparación y fuentes reales (Etapa 3)
│   │   ├── normalization.js
│   │   ├── compare-engine.js
│   │   ├── comparator-service.js
│   │   └── sources/
│   │       ├── open-prices-provider.js
│   │       ├── odepa-provider.js
│   │       ├── sernac-provider.js
│   │       ├── household-history-provider.js
│   │       ├── supabase-catalog-provider.js
│   │       └── official-retail-adapter.js
│   ├── data/
│   │   ├── indexeddb-adapter.js     # Persistencia local + sync_queue + sync_meta
│   │   ├── supabase-client.js       # Cliente Auth + REST + RPC
│   │   ├── household-service.js     # Hogares, integrantes e invitaciones
│   │   ├── supabase-cloud-store.js  # CRUD tablas compartidas
│   │   ├── supabase-realtime.js     # Suscripción WebSocket Realtime
│   │   ├── sync-engine.js           # Cola offline, reconexión y conflictos
│   │   ├── migration.js             # Migración idempotente local -> nube
│   │   └── repository.js            # MiHogarRepository
│   └── ui/                     # Vistas Inicio, Compras, Comparador, Presupuesto, Historial, Ajustes y modales
├── supabase/
│   ├── schema.sql                             # Tablas Etapa 2, índices, triggers, RPCs, RLS y Realtime
│   ├── comparator_schema.sql                  # Tablas Etapa 3 + RLS
│   ├── stage4_pantry_receipts_categories.sql  # Tablas Etapa 4 (pantry_items, receipts, receipt_items) y migración segura ropa -> feria_verduras
│   ├── stage5_multisource_comparator.sql      # Ampliación Etapa 5 (procedencia, coincidencia, regional_price_references) + RLS
│   ├── rls_tests.sql                          # Script SQL verificable para probar políticas RLS
│   └── functions/
│       ├── send-invitation/                   # Edge Function opcional para envío real de correos
│       └── fetch-supermarket-prices/          # Edge Function plantilla para conectores oficiales/partner Líder/Tottus
└── tests/
    ├── domain.test.mjs                 # Pruebas unitarias Etapa 1
    ├── stage2_phase*.test.mjs          # Pruebas unitarias y de integración Etapa 2
    ├── stage3_comparator.test.mjs      # Pruebas unitarias e integración Etapa 3 (Comparador + Open Prices + RLS)
    ├── stage4_pantry_receipts.test.mjs # Pruebas unitarias e integración Etapa 4 (Despensa, Boletas y migración categoría)
    ├── stage5_multisource.test.mjs     # Pruebas unitarias e integración Etapa 5 (Multifuente, ODEPA, SERNAC e Historial)
    ├── mock-supabase-server.mjs        # Servidor HTTP+WS de prueba con RLS simulado
    ├── e2e.mjs                         # Pruebas E2E Etapa 1 (Chrome Android + WebKit iPhone)
    ├── e2e_stage2.mjs                  # Pruebas E2E Etapa 2 escenarios A-K
    ├── e2e_stage3.mjs                  # Pruebas E2E Etapa 3 (Comparador + Compras)
    ├── e2e_stage4.mjs                  # Pruebas E2E Etapa 4 (Despensa, Boletas, Realtime y Feria y Verduras)
    └── e2e_stage5.mjs                  # Pruebas E2E Etapa 5 (Comparador Multifuente)
```

## Configuración de Supabase (pasos manuales)

1. **Crear proyecto en Supabase** (https://supabase.com).
2. **Ejecutar los esquemas SQL**:
   - Abre **SQL Editor** en tu proyecto Supabase.
   - Copia y ejecuta el contenido completo de [`supabase/schema.sql`](supabase/schema.sql) (Etapa 2).
   - Copia y ejecuta el contenido completo de [`supabase/comparator_schema.sql`](supabase/comparator_schema.sql) (Etapa 3: catálogo compartido, historial de precios y RLS).
   - Copia y ejecuta [`supabase/stage4_pantry_receipts_categories.sql`](supabase/stage4_pantry_receipts_categories.sql) (Etapa 4: `pantry_items`, `receipts`, `receipt_items`, RLS, Realtime y migración segura `ropa` → `feria_verduras`).
   - Copia y ejecuta [`supabase/stage5_multisource_comparator.sql`](supabase/stage5_multisource_comparator.sql) (Etapa 5: comercios adicionales, nivel de coincidencia, región y `regional_price_references`).
   - Opcionalmente ejecuta [`supabase/rls_tests.sql`](supabase/rls_tests.sql) (incluye `ROLLBACK`) para verificar las políticas RLS en PostgreSQL.
3. **Configurar Supabase Auth**:
   - En **Authentication → URL Configuration**, agrega `https://egahumada.github.io/Mi-hogarapp/` en **Site URL** y **Redirect URLs** (para recuperación de contraseña y confirmación de correo).
   - En **Authentication → Providers → Email**, habilita correo y contraseña.
4. **Conectar la aplicación**:
   - Copia `SUPABASE_URL` y `SUPABASE_ANON_KEY` (clave pública `anon`, **nunca** `service_role`) desde **Project Settings → API**.
   - Puedes configurarlas en [`src/config.js`](src/config.js) antes de hacer push a GitHub Pages, o ingresarlas directamente en la app desde **Ajustes → Conectar Supabase**.
5. **Envío de correos y conectores de supermercados (opcional — backend adicional)**:
   - GitHub Pages es un hosting estático y no puede guardar secretos SMTP/API.
   - Sin correo configurado, la app genera el enlace/código seguro de invitación para compartir por WhatsApp o correo personal, e informa honestamente que no se envió correo automático.
   - Para envío automático desde servidor, despliega la Edge Function [`supabase/functions/send-invitation/index.ts`](supabase/functions/send-invitation/index.ts):
     ```bash
     supabase functions deploy send-invitation
     supabase secrets set RESEND_API_KEY=re_tu_api_key INVITE_FROM_EMAIL="Mi Hogar <no-reply@tudominio.cl>"
     ```
   - Si cuentas con un feed o API oficial autorizada de Líder o Tottus, configura [`supabase/functions/fetch-supermarket-prices/index.ts`](supabase/functions/fetch-supermarket-prices/index.ts).

## Ejecución local y pruebas

```bash
# Servir localmente
python -m http.server 8080

# Pruebas unitarias y de integración (Etapas 1, 2 y 3)
node --test tests/*.test.mjs

# Pruebas E2E Etapa 1 (Android Chrome + iPhone WebKit)
node tests/e2e.mjs

# Pruebas E2E Etapa 2 (Escenarios A-K multiusuario, offline, RLS y migración)
node tests/e2e_stage2.mjs

# Pruebas E2E Etapa 3 (Comparador Líder/Tottus e integración con Compras)
node tests/e2e_stage3.mjs

# Pruebas E2E Etapa 4 (Despensa, Escáner de boletas y Feria y Verduras)
node tests/e2e_stage4.mjs

# Pruebas E2E Etapa 5 (Comparador Multifuente: ODEPA, SERNAC, otras tiendas e historial)
node tests/e2e_stage5.mjs
```
