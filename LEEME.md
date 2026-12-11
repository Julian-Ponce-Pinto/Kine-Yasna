# Ejercicio Terapéutico y Kinesioterapia · Yasna Garrido Mella Kinesiología

App web de ejercicios con usuarios por nombre, historial, seguimiento y pautas nuevas desde PDF.

## Roles

- **Usuario (paciente):** entra solo con su nombre, sin clave. Ve las pautas, hace los ejercicios y ve **solo su propio historial y seguimiento**.
- **Administradora:** en la pantalla de entrada toca **"Ingreso administradora"** y escribe la clave (`ADMIN_PASSWORD`).
  Ve el avance de **todos** los usuarios, puede editar, ocultar o eliminar usuarios, agregar o quitar pautas y descargar el respaldo.
Los datos (usuarios, historial, pautas e imágenes) se guardan en una base de datos PostgreSQL.

## Publicar en Render (paso a paso)

1. **Sube esta carpeta a GitHub**
   - Crea una cuenta en https://github.com (si no tienes).
   - Crea un repositorio nuevo (por ejemplo `ejercicio-terapeutico`), puede ser privado.
   - Sube todos los archivos de esta carpeta (botón "Add file" → "Upload files"), incluida la carpeta `public`.

2. **Crea la app en Render**
   - Entra a https://render.com e inicia sesión con tu cuenta de GitHub.
   - Arriba a la derecha: **New → Blueprint**.
   - Elige tu repositorio `ejercicio-terapeutico` y pulsa **Apply**.
   - Render te pedirá el valor de **ADMIN_PASSWORD**: escribe la clave que usará la administradora
     (mínimo 8 caracteres, que no sea fácil de adivinar).
   - Render crea dos cosas: la app web y la base de datos. Espera unos minutos.

   Si ya habías creado la app antes de esta versión: en Render entra al servicio `ejercicio-terapeutico` →
   **Environment** → **Add Environment Variable** y agrega `ADMIN_PASSWORD` (tu clave) y `SESSION_SECRET`
   (cualquier texto largo y secreto). Luego pulsa **Save Changes**.

3. **Abre tu app**
   - En el panel de Render entra a `ejercicio-terapeutico`. Arriba aparece la dirección,
     por ejemplo `https://ejercicio-terapeutico.onrender.com`. Esa es la que compartes con tus pacientes.

## Muy importante: que los datos no se borren

- La base de datos **gratuita** de Render **se elimina a los 30 días** (con 14 días extra para pasarla a un plan pagado).
  Para guardar la información de forma permanente, antes de que venza entra a la base de datos
  `ejercicio-terapeutico-db` en Render y cámbiala a un plan pagado (**Basic**, el más pequeño).
- La app web gratuita se "duerme" después de 15 minutos sin visitas. La primera persona que entra después
  espera cerca de 1 minuto mientras despierta; luego funciona normal. Con un plan pagado no se duerme.
- En **Seguimiento** (solo administradora) hay un botón **"Descargar respaldo de todos los datos"**. Úsalo de vez en cuando
  para tener una copia en tu computador.

## Probar en tu computador (opcional)

Necesitas Node.js 18 o más nuevo.

```
npm install
npm start
```

Abre http://localhost:3000. Sin base de datos configurada, los datos se guardan en el archivo `data.json` (solo para pruebas).
Para usar PostgreSQL, define la variable `DATABASE_URL` antes de `npm start`.

## Archivos

- `public/index.html` — la app (pantallas, ejercicios, imágenes y logo).
- `server.js` — el servidor que guarda y entrega los datos.
- `render.yaml` — la receta para que Render cree la app y la base de datos.
