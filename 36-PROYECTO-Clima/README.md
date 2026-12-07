# Ejercicio de clima - ejecución local segura

Este ejercicio conserva el HTML, CSS y cálculo de temperaturas originales. Las consultas meteorológicas pasan por un intermediario local, nunca directamente desde el navegador al proveedor.

## Requisitos y configuración

- Node.js 24 (sin paquetes npm adicionales).
- Una clave de OpenWeatherMap propia y válida. Copia gateway/.env.example a gateway/.env.local y completa solo el valor de OPENWEATHERMAP_API_KEY con un editor local. No compartas ese archivo ni lo añadas a Git. Si la clave anterior estuvo publicada, no la reutilices.
- Alternativamente, carga un archivo privado existente mediante: node --env-file="RUTA_PRIVADA_AL_ARCHIVO" serve.mjs. La clave no debe escribirse en la línea de comandos. No es necesario duplicar la credencial.

Desde el directorio 36-PROYECTO-Clima:

    node serve.mjs

Abre http://127.0.0.1:8787/. Para usar otro puerto local disponible: node serve.mjs 8788. Para cerrar el servidor, pulsa Ctrl+C en su terminal.

El servidor se limita a 127.0.0.1, sirve solo cuatro archivos públicos y una ruta de clima; no sirve la configuración ni el código del intermediario. El intermediario reutiliza la implementación del proyecto React de Anparcus (commit 2fb9f36e8d80e61202fc88ba3eab8987c5f7cbea), con cuota local, validación de entradas, tiempo de espera y filtrado de resultados.

Este servidor es para uso local de desarrollo, no para producción. Abrir index.html directamente o publicar solamente los archivos estáticos (por ejemplo, en GitHub Pages) no proporciona la ruta /api/weather. No se debe volver a incrustar una clave en JavaScript.

## Pruebas

    node --test serve.test.mjs

Las pruebas utilizan un proveedor simulado y no consumen cuota de OpenWeatherMap.
