# Homelab Cluster Monitor (HCM)

Observatorio de telemetría en tiempo real para clusters de mini PCs y servidores domésticos. Combina una vista pública de monitoreo en vivo (solo lectura) con un panel de administración protegido mediante JWT y confirmación por correo electrónico SMTP.

---

## Características

- **Observatorio Público en Tiempo Real (`01 / RACK LIVE`):**
  - Topbar estilo terminal (`hcm@homelab:~$ ./cluster --watch`) con indicador `● LIVE`, latencia de respuesta y frecuencia de refresco configurable (`2s / 5s / 10s / Pausa`).
  - Banda Bento superior con estado global del cluster, carga CPU promedio, memoria agregada, termometría (`AVG / MAX °C`), tráfico total de red (`↓ IN / ↑ OUT Mbps`) y contador de registros.
  - Unidades de rack 1U/2U con LEDs físicos de estado, especificaciones de hardware, comparativa `Δ vs 24h` y micrográficas sparkline SVG sin dependencias externas.
  - Inspector técnico lateral con gráficas históricas SVG (`CPU`, `RAM`, `Temperatura`) y consola de eventos del cluster en vivo (`EVENT STREAM`).
  - Exportación directa de logs de métricas importantes de las simulaciones en **JSON** y **CSV**, con alcance configurable (`Cluster completo` o `Nodo seleccionado`).
- **Autenticación y Verificación por Correo Electrónico (SMTP):**
  - Registro de operadores con cifrado de contraseñas (`bcryptjs`).
  - Confirmación obligatoria de correo mediante código OTP de 6 dígitos y enlace directo con expiración de 15 minutos (`nodemailer`).
  - Inicio de sesión con tokens JWT (`jsonwebtoken`), reenvío de códigos con cooldown y recuperación/restablecimiento de contraseña por correo.
- **Panel de Administrador Protegido (`02 / GESTIÓN RACK`):**
  - Gestión completa del rack: montar nuevos nodos (el simulador les asigna carga automáticamente), desmontaje lógico (*soft delete*), restauración y purga permanente con confirmación.
  - Control dinámico del intervalo global de muestreo del simulador e inyección manual de muestras de telemetría.
- **Arquitectura Web + Worker + BD (3 contenedores, 1 sola imagen propia):** `hcm-app` (Express + SPA estática, 100% stateless y escalable), `hcm-simulator` (worker independiente que reutiliza `hcm-app:latest` y reporta vía HTTP `POST /api/metrics`) y `hcm-postgres` (PostgreSQL 15).
- **Accesibilidad (WCAG AA):** `skip-link`, roles ARIA (`tablist`, `dialog`, `status`, `log`), navegación completa por teclado (`Enter`/`Space`/`Escape`), contraste calibrado y soporte `prefers-reduced-motion`.

---

## Arquitectura del Sistema

```
┌────────────────────────────────────────────────────────────────────────┐
│              hcm-app (Web + API · Imagen: hcm-app:latest)              │
│                                      Puerto: 3000 (Stateless, 1..N)    │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │                Frontend SPA Unificado (frontend/)                │  │
│  │  • 01 / RACK LIVE     : Observatorio público + export JSON/CSV   │  │
│  │  • 02 / GESTIÓN RACK  : Inventario CRUD y control (Admin JWT)    │  │
│  └──────────────────────────────────────────────────────────────────┘  │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │                    API REST & Seguridad                          │  │
│  │  • /api/cluster/overview (Público)  • /api/auth/* (JWT + SMTP)   │  │
│  │  • /api/nodes, /api/metrics, /api/settings, /api/stats           │  │
│  └─────────────────────────────────┬────────────────────────────────┘  │
└────────────────────────────────────┼───────────────────────────────────┘
                       ▲             │ Pool pg (Puerto 5432)
   HTTP POST           │             ▼
   /api/metrics        │   ┌─────────────────────────────────────────────┐
┌──────────────────────┴─┐ │      hcm-postgres (PostgreSQL 15)           │
│ hcm-simulator (Worker) │ │                                Puerto 5432  │
│ Imagen: hcm-app:latest │ │  • cluster_nodes   : Catálogo de nodos      │
│ node simulator/worker  │ │  • metrics         : Serie temporal         │
│ (1 réplica, opcional)  │ │  • admin_users     : Operadores + OTP       │
└────────────────────────┘ │  • app_settings    : Config persistente     │
                           │  • latest_metrics / metrics_24h_avg (vistas)│
                           └─────────────────────────────────────────────┘
```

---

## Inicio Rápido

### Requisitos

- [Docker](https://docs.docker.com/get-docker/) y Docker Compose instalados y en ejecución.

### 1. Configurar variables de entorno

Crea `.env` a partir de la plantilla:

```bash
cp .env.example .env
```

Configura `JWT_SECRET` y tus credenciales SMTP (por ejemplo, una cuenta de Gmail con **Contraseña de Aplicación** generada en [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)):

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=tu_correo@gmail.com
SMTP_PASS=tu_app_password_de_16_caracteres
SMTP_FROM="HCM Monitor <tu_correo@gmail.com>"
```

### 2. Construir y levantar los servicios

```bash
docker compose up -d --build
```

*(Si posteriormente modificas variables en `.env`, recarga la aplicación con `docker compose up -d app`. Si deseas operar solo con agentes reales sin el simulador, levanta únicamente `docker compose up -d postgres app` y define `ENABLE_SIMULATOR=false`.)*

### 3. Acceder al sistema

| Recurso | URL | Acceso |
|---|---|---|
| **Observatorio & Panel Admin** | [http://localhost:3000](http://localhost:3000) | Público (Admin vía login) |
| **API Metadata** | [http://localhost:3000/api](http://localhost:3000/api) | Público |
| **Health Check** | [http://localhost:3000/health](http://localhost:3000/health) | Público |

### 4. Crear una cuenta de administrador

No existen credenciales predefinidas:
1. Haz clic en **ACCESO ADMIN** en la barra superior.
2. Selecciona **Crear cuenta de operador** e ingresa tu nombre, correo electrónico y contraseña (mínimo 8 caracteres).
3. Confirma tu cuenta ingresando el código de **6 dígitos** enviado a tu correo (o haciendo clic en el botón del mismo mensaje) para habilitar la pestaña **02 / GESTIÓN RACK**.

---

## Perfiles de Mini PCs Simulados

Al iniciar por primera vez, PostgreSQL crea 5 nodos base con distintos patrones de carga:

| Host ID | Nombre | Especificaciones | Patrón de Carga | Ubicación |
|---|---|---|---|---|
| `mini-pc-01` | HomeServer-Alpha | 8 cores, 16 GB RAM, 512 GB | Alta carga sostenida | Rack Principal - Nivel 1 |
| `mini-pc-02` | HomeServer-Beta | 8 cores, 16 GB RAM, 512 GB | Carga media oscilante | Rack Principal - Nivel 2 |
| `mini-pc-03` | HomeServer-Gamma | 6 cores, 12 GB RAM, 256 GB | Baja carga constante | Escritorio - Zona A |
| `mini-pc-04` | HomeServer-Delta | 4 cores, 8 GB RAM, 256 GB | Picos y ráfagas periódicas | Escritorio - Zona B |
| `mini-pc-05` | HomeServer-Epsilon | 4 cores, 8 GB RAM, 128 GB | Carga muy baja (IoT Hub) | Estantería - IoT Hub |

Cualquier nodo nuevo que montes desde el Panel Admin recibe automáticamente un perfil de simulación dinámico basado en sus especificaciones de hardware. Si deseas recibir únicamente telemetría de agentes reales vía `POST /api/metrics`, no levantes el servicio `simulator` (o define `simulator.enabled: false` en Helm) y establece `ENABLE_SIMULATOR=false` en `.env`.

---

## Endpoints de la API REST

### Observatorio Público

- `GET /api/cluster/overview` - Instantánea consolidada del cluster (nodos, últimas métricas, sparklines SVG de 24 puntos, promedios 24h y configuración).
- `GET /api/nodes` - Lista de nodos activos.
- `GET /api/metrics/latest` - Últimas métricas por nodo activo.
- `GET /api/metrics/recent?limit=250&host_id=` - Logs recientes de métricas de simulación de nodos activos (opcionalmente filtrados por nodo).
- `GET /api/metrics/history/:host_id?limit=40` - Historial cronológico de un nodo.
- `GET /api/metrics/summary` - Resumen estadístico de las últimas 24 horas.
- `GET /api/stats` - Estadísticas generales del cluster.
- `GET /api/settings/metrics-interval` - Intervalo actual del simulador.
- `POST /api/metrics` - Ingesta de métricas desde el worker `hcm-simulator` o agentes externos.
- `GET /health` - Estado del servidor y conectividad con PostgreSQL.

### Autenticación y Confirmación por Correo (`/api/auth`)

- `POST /api/auth/register` - Registra un operador y envía código OTP de 6 dígitos + enlace de verificación por SMTP.
- `POST /api/auth/verify` - Confirma el correo mediante `{ email, code }` o `{ token }` y devuelve sesión JWT.
- `POST /api/auth/resend-verification` - Reenvía el código de confirmación (cooldown de 30s).
- `POST /api/auth/login` - Autentica un usuario verificado y emite token JWT (`Bearer`).
- `POST /api/auth/forgot-password` - Envía código de recuperación de contraseña al correo.
- `POST /api/auth/reset-password` - Restablece la contraseña validando el código recibido.
- `GET /api/auth/me` *(JWT)* - Perfil del administrador autenticado.
- `GET /api/auth/users` *(JWT)* - Listado de operadores registrados.

### Administración Protegida *(Requiere `Authorization: Bearer <token>`)*

- `GET /api/nodes/all` - Inventario completo (activos y desmontados).
- `POST /api/nodes` - Monta un nuevo nodo en el rack o restaura uno previo.
- `DELETE /api/nodes/:host_id` - Desmontaje lógico (*soft delete*) o `?permanent=true` para purga permanente.
- `POST /api/nodes/:host_id/restore` - Restaura un nodo desmontado.
- `POST /api/metrics/manual` - Inserta una muestra manual de telemetría.
- `POST /api/settings/metrics-interval` - Persiste en `app_settings` (PostgreSQL) y actualiza en caliente la frecuencia del simulador (2000–60000 ms).

---

## Base de Datos (PostgreSQL)

El esquema inicial vive en `backend/init.sql` y `backend/config/initDb.js` verifica y asegura automáticamente las tablas y vistas al arrancar.

- **`cluster_nodes`:** Catálogo de nodos con `host_id`, `hostname`, `location`, `cpu_cores`, `ram_total_gb`, `disk_total_gb`, `os`, `status` y `deleted_at`.
- **`metrics`:** Serie temporal de telemetría con índices en `(host_id, timestamp DESC)` y `(timestamp DESC)`.
- **`admin_users`:** Operadores autenticados, hashes `bcrypt`, estado de verificación y códigos/tokens temporales.
- **`app_settings`:** Configuración global persistente compartida entre réplicas de `hcm-app` y el worker `hcm-simulator` (por ejemplo `metrics_interval_ms`).
- **`latest_metrics` (vista):** Última medición registrada por cada nodo activo.
- **`metrics_24h_avg` (vista):** Promedios y extremos de las últimas 24 horas por nodo.

### Acceso directo vía CLI

```bash
docker exec -it hcm-postgres psql -U admin -d homelab_monitor
```

---

## Operación y Comandos Útiles

```bash
# Ver logs en tiempo real de la aplicación o del simulador
docker compose logs -f app
docker compose logs -f simulator

# Recargar variables de entorno (.env) sin reconstruir
docker compose up -d app

# Levantar solo web + BD (modo agentes reales, sin simulador)
docker compose up -d postgres app

# Reconstruir la imagen compartida hcm-app:latest
docker compose up -d --build

# Detener servicios preservando los datos
docker compose down

# Detener y reiniciar la base de datos desde cero
docker compose down -v

# Ejecutar linter del backend
npm --prefix backend run lint
```

---

## Despliegue en Kubernetes, Helm y CI/CD

### Kubernetes (`k8s/`)

Manifiestos preparados para desplegar `hcm-app` (stateless, escalable), `hcm-simulator` (singleton, 1 réplica) y `postgres` con ConfigMap, Secret e Ingress:

```bash
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/
```

### Helm (`helm/hcm/`)

```bash
# Desarrollo (1 réplica de hcm-app + 1 réplica de hcm-simulator)
helm upgrade --install hcm helm/hcm -f helm/hcm/values-dev.yaml -n homelab-cluster-monitor --create-namespace

# Producción (2 réplicas stateless de hcm-app + 1 réplica de hcm-simulator)
helm upgrade --install hcm helm/hcm -f helm/hcm/values-prod.yaml -n homelab-cluster-monitor --create-namespace

# Producción solo con agentes reales (sin desplegar hcm-simulator)
helm upgrade --install hcm helm/hcm -f helm/hcm/values-prod.yaml --set simulator.enabled=false -n homelab-cluster-monitor --create-namespace
```

### GitHub Actions (`.github/workflows/`)

- **CI (`ci.yml`):** Ejecuta ESLint en `backend/`, valida `docker compose config` y construye la imagen Docker.
- **CD (`cd.yml`):** Flujo manual (`workflow_dispatch`) que publica la imagen `hcm-app` en Docker Hub y despliega el chart en EKS con Helm.

---

## Estructura del Proyecto

```
HCM/
├── docker-compose.yml              # Orquestación de app + simulator + postgres
├── Dockerfile                      # Imagen compartida hcm-app:latest (Node 18 Alpine)
├── .env.example                    # Plantilla de variables de entorno
├── README.md                       # Documentación del proyecto
│
├── backend/
│   ├── config/
│   │   ├── database.js             # Pool PostgreSQL
│   │   └── initDb.js               # Verificación/migración segura al iniciar
│   ├── controllers/
│   │   ├── authController.js       # Registro, verificación OTP, login y reset
│   │   ├── clusterController.js    # Endpoint consolidado /api/cluster/overview
│   │   ├── metricsController.js    # Ingesta, historial y consultas de métricas
│   │   ├── nodesController.js      # CRUD y restauración de nodos
│   │   ├── settingsController.js   # Frecuencia dinámica persistida en app_settings
│   │   └── statsController.js      # Estadísticas globales y healthcheck
│   ├── middleware/
│   │   └── authMiddleware.js       # Validación JWT Bearer
│   ├── routes/
│   │   ├── auth.js
│   │   ├── cluster.js
│   │   ├── metrics.js
│   │   ├── nodes.js
│   │   ├── settings.js
│   │   └── stats.js
│   ├── services/
│   │   └── emailService.js         # Envío SMTP HTML (confirmación y recuperación)
│   ├── simulator/
│   │   ├── profiles.js             # Perfiles base de mini-PCs
│   │   ├── metricsGenerator.js     # Generador de telemetría realista
│   │   ├── simulatorService.js     # Cliente HTTP que reporta a POST /api/metrics
│   │   └── worker.js               # Entrypoint del contenedor hcm-simulator
│   ├── index.js                    # Entrypoint Express (Web + API stateless)
│   ├── init.sql                    # Esquema inicial PostgreSQL
│   └── package.json
│
├── frontend/
│   ├── index.html                  # SPA unificada (Observatorio + Admin + Auth)
│   ├── styles.css                  # Sistema visual Precision Telemetry / Rack
│   ├── app.js                      # Estado, gráficas SVG, auth y gestión admin
│   └── js/
│       └── api.js                  # Cliente HTTP con soporte Bearer JWT
│
├── k8s/                            # Manifiestos Kubernetes (app, simulator, postgres, ingress)
├── helm/                           # Chart Helm parametrizado (dev / prod, simulator.enabled)
└── .github/workflows/              # Pipelines CI/CD
```

---

## Variables de Entorno

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `PORT` | `3000` | Puerto HTTP de la aplicación |
| `NODE_ENV` | `development` | Entorno de ejecución (`development` / `production`) |
| `DB_HOST` | `postgres` | Host de PostgreSQL |
| `DB_PORT` | `5432` | Puerto de PostgreSQL |
| `DB_NAME` | `homelab_monitor` | Nombre de la base de datos |
| `DB_USER` | `admin` | Usuario de PostgreSQL |
| `DB_PASSWORD` | `admin123` | Contraseña de PostgreSQL |
| `API_URL` | `http://app:3000` | URL base del servidor `hcm-app` usada por el worker `hcm-simulator` |
| `ENABLE_SIMULATOR` | `true` | Indica en la UI/API si el modo simulación está activo (`simulator.enabled` en Helm) |
| `METRICS_INTERVAL` | `5000` | Intervalo de muestreo en ms |
| `JWT_SECRET` | — | Clave secreta para firmar tokens JWT |
| `JWT_EXPIRES_IN` | `24h` | Duración de la sesión JWT |
| `APP_BASE_URL` | `http://localhost:3000` | URL base usada en enlaces de confirmación |
| `SMTP_HOST` | `smtp.gmail.com` | Servidor SMTP |
| `SMTP_PORT` | `587` | Puerto SMTP |
| `SMTP_USER` | — | Cuenta de usuario SMTP |
| `SMTP_PASS` | — | Contraseña o App Password SMTP (sin espacios) |
| `SMTP_FROM` | — | Remitente visible en los correos enviados |

---

## Licencia

MIT License - Libre para uso personal, educativo y comercial.
