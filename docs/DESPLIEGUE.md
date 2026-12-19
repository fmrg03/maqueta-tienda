# Guía de despliegue (Railway)

Pasos para publicar la tienda en Railway con cuatro servicios: **PostgreSQL**, **Redis**, **backend** (NestJS) y **frontend** (Next.js).

> **Qué está probado y qué no.** Las piezas de código de esta guía se probaron contra un Postgres y un Redis reales: migraciones compiladas, cambio de contraseña de `app_backend`, seed del admin, arranque en modo producción (con conexiones seguras e inseguras) y límite de peticiones por IP. **Lo que no se probó es Railway en sí**: los nombres de menús y variables vienen de su documentación y pueden cambiar. Si algo no coincide, manda la pantalla.

## 0. Antes de empezar

- `main` con todo mergeado, CI en verde y etiquetado (`v0.1.0` o posterior).
- Un respaldo de tu base de desarrollo, por si migras datos (ver sección 6).
- Decide si usarás dominio propio. Sin él, Railway da uno `*.up.railway.app` por servicio.

## 1. Servicios

| Servicio | Origen | Root Directory | Notas |
|---|---|---|---|
| Postgres | plantilla de Railway | — | Guarda los datos |
| Redis | plantilla de Railway | — | **Obligatorio**: lo usan el límite de peticiones y la validación de sesiones. Si cae, nadie inicia sesión |
| backend | tu repo | `/backend` | Con un **volumen** montado en `/data` (imágenes) |
| frontend | tu repo | `/frontend` | |

En cada servicio de código: *Settings → Source → Root Directory*. Ojo: el archivo de configuración (`railway.toml`) no sigue al Root Directory; no lo necesitas, todo se configura en el panel.

## 2. Variables

**Backend**

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `postgres://app_backend:<APP_DB_PASSWORD>@<host privado de Postgres>:5432/<base>` (usuario **app_backend**, ver sección 3) |
| `MIGRATION_DATABASE_URL` | La `DATABASE_URL` que muestra el servicio Postgres (el dueño). Solo la usan las migraciones |
| `REDIS_URL` | La `REDIS_URL` del servicio Redis |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Dos cadenas aleatorias **distintas** y largas (no las de desarrollo) |
| `CORS_ORIGIN` | Dominio exacto del frontend, con `https://` y sin `/` final |
| `API_PUBLIC_URL` | Dominio público de la API (sale en los enlaces al PDF por WhatsApp) |
| `TRUST_PROXY` | `1` (o `2` si pones Cloudflare delante de Railway). Nunca `true` |
| `UPLOADS_DIR` | `/data/uploads` (dentro del volumen) |
| el resto | SMTP, `VENTAS_EMAIL`, `EMPRESA_TELEFONO`, etc., como en `backend/.env.example` |

En Railway puedes referenciar variables de otro servicio con la sintaxis `${{Postgres.NOMBRE}}`; si una referencia no existe, copia el valor desde la pestaña *Variables* del servicio.

**Frontend**

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_API_URL` | Dominio público de la API. **Se fija al compilar**: si la cambias, hay que volver a desplegar el frontend |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | Número de ventas, solo dígitos con código de país |

## 3. Primera instalación (el orden importa)

La base nueva tiene que estar migrada y `app_backend` con su contraseña **antes** de que arranque la API, porque en producción la API se niega a iniciar si no puede conectarse como ese usuario.

1. Crea el proyecto y añade **PostgreSQL** y **Redis**.
2. Confirma que el usuario de Postgres es superusuario (las migraciones crean roles y el seed del admin lo necesita, porque las tablas tienen `FORCE ROW LEVEL SECURITY`). Con la URL pública del servicio Postgres (`DATABASE_PUBLIC_URL`):
   ```powershell
   psql "<DATABASE_PUBLIC_URL>" -c "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
   ```
   Debe mostrar `rolsuper = t`. Si no, detente: las migraciones o el seed fallarán.
3. Desde **tu PC**, en la carpeta `backend`, corre las migraciones y el resto de la preparación contra la base de Railway:
   ```powershell
   $env:MIGRATION_DATABASE_URL = "<DATABASE_PUBLIC_URL>"
   pnpm migration:run

   # contraseña nueva para app_backend (24+ caracteres: letras, números, - y _)
   $b = [byte[]]::new(24); [Security.Cryptography.RNGCryptoServiceProvider]::new().GetBytes($b)
   $env:APP_DB_PASSWORD = -join ($b | ForEach-Object { $_.ToString("x2") })
   $env:APP_DB_PASSWORD    # guárdala en tu gestor de contraseñas: la necesitas en DATABASE_URL
   pnpm db:set-app-password

   $env:SEED_ADMIN_EMAIL = "tu-correo"; $env:SEED_ADMIN_NOMBRE = "Tu nombre"; $env:SEED_ADMIN_PASSWORD = "una-clave-larga-y-unica"
   pnpm seed:admin

   # IMPORTANTE: limpia las variables para no apuntar tus próximos comandos a producción
   Remove-Item Env:MIGRATION_DATABASE_URL, Env:APP_DB_PASSWORD, Env:SEED_ADMIN_PASSWORD
   ```
   Si la conexión pública falla por SSL, prueba añadiendo `?sslmode=no-verify` a la URL.
4. Crea el servicio **backend** (Root Directory `/backend`) y cárgale las variables de la sección 2. En *Settings*:
   - **Pre-deploy Command**: `pnpm migration:run:prod`. Aplica migraciones nuevas en cada despliegue, con la URL del dueño.
     No pude comprobar si el pre-deploy llega a la red privada de Railway. Si falla con un error de conexión, en `MIGRATION_DATABASE_URL` pon la URL **pública** (`DATABASE_PUBLIC_URL`) en lugar de la privada.
   - **Healthcheck Path**: `/health`.
   - **Volume**: móntalo en `/data`. Los volúmenes no están disponibles durante el build ni el pre-deploy; solo cuando la app ya corre.
   - Si no detecta solo los comandos: build `pnpm install --frozen-lockfile && pnpm build`, inicio `pnpm start`.
   - *Networking → Generate Domain* para tener la URL pública.
5. Crea el servicio **frontend** (Root Directory `/frontend`) con `NEXT_PUBLIC_API_URL` apuntando al dominio de la API, y genera su dominio.
6. Vuelve al backend y rellena `CORS_ORIGIN` y `API_PUBLIC_URL` con los dominios reales. Redespliega el backend.

## 4. Verificación después del primer despliegue

- `https://<api>/health` responde 200. Si la API arrancó, ya pasó la comprobación de que **no** se conecta como superusuario.
- Inicia sesión en el panel con el admin y crea un usuario de cada rol (ventas, asesor, contabilidad). Entra con cada uno y comprueba que el menú y las acciones cambian.
- Crea un presupuesto, envíalo y abre el enlace público del PDF desde una ventana de incógnito.
- Sube una imagen a un producto, **redespliega el backend** y comprueba que la imagen sigue ahí (si desaparece, el volumen o `UPLOADS_DIR` no están bien).
- Desde dos redes distintas (por ejemplo, PC y móvil con datos), entra a la tienda a la vez: no debe haber `429` cruzados. Si los hay, revisa `TRUST_PROXY`.
- El captcha viene desactivado (`CAPTCHA_ENABLED=false`) y el `.env.example` indica activarlo solo cuando el widget de Turnstile esté integrado en el frontend. Revisa ese punto antes de abrir los formularios públicos al tráfico real: sin captcha solo los protege el límite por IP y por teléfono.

## 5. Despliegues siguientes

Cada merge a `main` despliega solo. Las migraciones nuevas corren en el pre-deploy; según la documentación de Railway, si el pre-deploy falla el despliegue no avanza. Las migraciones de este proyecto **no son reversibles** (`RolesPermisos` no tiene `down`): haz un respaldo antes de mergear una migración a `main`.

## 6. Respaldos

Desde tu PC, con la URL pública (usa un `pg_dump` de versión igual o mayor que la del servidor):

```powershell
pg_dump "<DATABASE_PUBLIC_URL>" -Fc -f "respaldo-$(Get-Date -Format yyyy-MM-dd).dump"
```

Guárdalo **fuera de Railway**. Prueba una vez que se puede restaurar (en una base de pruebas, no en producción): `pg_restore -d "<base de pruebas>" --no-owner respaldo.dump`. Un respaldo que nunca se restauró no se sabe si sirve. Las imágenes viven en el volumen y no están en el dump.

## 7. Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| La API no arranca: *"Conexión a la base insegura"* | `DATABASE_URL` usa un superusuario, o conserva la contraseña `cambiar-en-produccion`. Debe ser `app_backend` con la clave de `db:set-app-password` |
| Todos reciben `429` a la vez | Falta `TRUST_PROXY` (o vale `0`): todos comparten la IP del proxy |
| `seed:admin` falla con *"violates row-level security policy"* | El usuario de `MIGRATION_DATABASE_URL` no es superusuario |
| Las migraciones fallan con *"permission denied to create role"* | Ese usuario no puede crear roles |
| El frontend llama a `localhost` | `NEXT_PUBLIC_API_URL` no estaba definida al compilar: define y vuelve a desplegar |
| Errores de CORS en el navegador | `CORS_ORIGIN` no coincide exactamente con el origen del frontend (esquema, dominio, sin `/` final) |
| Las imágenes desaparecen al redesplegar | Falta el volumen o `UPLOADS_DIR` apunta fuera de él |
| El build del frontend falla descargando fuentes | El build descarga las fuentes de Google y necesita salida a internet |

## 8. Pendiente para más adelante

- Notificaciones automáticas por WhatsApp: CallMeBot es solo para pruebas; en producción hace falta la API oficial (WhatsApp Cloud API o un proveedor como Twilio). No bloquea el piloto: el botón `wa.me` sigue funcionando.
- Pasar las imágenes a Cloudflare R2 o S3 (hoy, volumen en un solo servidor).
- Alertas y monitoreo (que algo te avise si `/health` deja de responder).
- La caché de permisos por rol vive en memoria del proceso (30 s): con más de una réplica de la API, un cambio de permisos tarda hasta 30 s en llegar a todas.
