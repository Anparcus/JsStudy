# Ejercicio Pixabay - ejecución local segura

Este ejercicio conserva la interfaz original y su enfoque didáctico. Las consultas de imágenes se realizan a través de un intermediario local. Se usan 30 resultados por página, hasta 500 resultados y filtros de fotografía y búsqueda segura.

Requisitos: Node.js 24, sin instalar dependencias npm. Copia gateway/.env.example como gateway/.env.local, añade una clave propia y válida de Pixabay y guarda el archivo fuera de Git. No reutilices claves expuestas ni escribas credenciales en el comando de inicio.

Desde este directorio ejecuta:

    node serve.mjs

Abre http://127.0.0.1:8789/. Otro puerto local disponible: node serve.mjs 8790. Ctrl+C detiene el servidor.

Si ya existe un archivo privado compatible, se puede cargar mediante node --env-file="RUTA_PRIVADA_AL_ARCHIVO" serve.mjs, sin duplicar la clave.

El servidor escucha exclusivamente en 127.0.0.1, limita las consultas, valida respuestas y guarda en gateway/.cache/ los resultados durante 24 horas. No sirvas esta carpeta ni compartas el archivo de credenciales. Las vistas previas son temporales; cada resultado identifica Pixabay como fuente y enlaza a su página original. Consulta https://pixabay.com/api/docs/ antes de utilizar la API.

El alojamiento estático y abrir index.html directamente no proporcionan /api/images. Este servidor es para uso local de desarrollo, no un despliegue de producción.

Pruebas automatizadas, sin llamar al proveedor:

    node --test serve.test.mjs
