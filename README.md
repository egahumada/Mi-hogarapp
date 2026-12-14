# Mi Hogar (Etapa 1 — v1.0.0)

Aplicación web progresiva (PWA) móvil-primaria para organizar las compras del hogar, controlar el presupuesto mensual en pesos chilenos (**CLP**) y mantener el historial mensual con persistencia local en **IndexedDB**.

## Funcionalidades implementadas

- **Dashboard principal (`Inicio`)**: muestra dinero disponible, presupuesto mensual, gastos reales, saldo proyectado y progreso por categoría.
- **Cinco categorías**: `Despensa`, `Carnes`, `Aseo del hogar`, `Ropa` y `Cuidado personal`.
- **Gestión completa de productos (`Compras`)**: crear, editar y eliminar productos con cantidad, unidad, precio estimado y precio real al comprar.
- **Control sin duplicación de gastos**: cada producto es la única fuente de verdad; al marcar o desmarcar como comprado se recalcula el gasto real sin duplicar registros.
- **Búsqueda y filtros**: búsqueda instantánea (insensible a tildes), filtro por estado (`Todos`, `Pendientes`, `Comprados`) y por categoría.
- **Listas mensuales e historial (`Historial`)**: creación de listas mensuales, guardado/cierre de cortes mensuales en historial y copia de productos desde meses anteriores.
- **Presupuesto configurable (`Presupuesto`)**: presupuesto mensual global y topes opcionales por categoría en CLP.
- **Respaldo y PWA (`Ajustes`)**: exportación e importación de respaldo JSON, tema claro/oscuro/automático, soporte offline con Service Worker e instalación en iPhone y Android.

## Arquitectura preparada para Supabase (Etapa 2)

```text
src/
├── domain/          # Reglas de negocio puras (CLP, cálculos, fechas, categorías)
├── data/
│   ├── storage-adapter.js        # Contrato StorageAdapter
│   ├── indexeddb-adapter.js      # Implementación local IndexedDB (Etapa 1)
│   ├── supabase-adapter.stub.js  # Adaptador base para Supabase (Etapa 2)
│   ├── repository.js             # MiHogarRepository
│   └── types.js                  # Modelos con UUID y campos relacionales
├── ui/              # Vistas y modales bottom-sheet móviles
└── styles/          # Diseño responsivo con safe-area-inset para iOS/Android
supabase/
└── schema.sql       # Tablas SQL y políticas RLS equivalentes a IndexedDB
```

## Ejecución local

Sirve la carpeta raíz con cualquier servidor HTTP estático, por ejemplo:

```bash
python -m http.server 8080
```

Luego abre `http://localhost:8080` en tu navegador o celular.

## Pruebas

```bash
node --test tests/domain.test.mjs
node tests/e2e.mjs
```
