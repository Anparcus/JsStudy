const resultado = document.querySelector('#resultado');
const formulario = document.querySelector('#formulario');
const paginacionDiv = document.querySelector('#paginacion');

const registrosPorPagina = 30;
let totalPaginas = 0;
let iterador;
let paginaActual = 1;
let terminoActivo = '';
let consultaActiva = 0;

window.onload = () => {
    formulario.addEventListener('submit', validarFormulario);
};

function validarFormulario(e) {
    e.preventDefault();
    const terminoBusqueda = document.querySelector('#termino').value.trim();
    if (!terminoBusqueda || terminoBusqueda.length > 100) {
        mostrarAlerta('Introduce un término de búsqueda de 1 a 100 caracteres.');
        return;
    }
    terminoActivo = terminoBusqueda;
    paginaActual = 1;
    return buscarImagenes();
}

function mostrarAlerta(mensaje) {
    if (document.querySelector('.bg-red-100')) return;
    const alerta = document.createElement('p');
    alerta.classList.add('bg-red-100', 'border-red-400', 'text-red-700', 'px-4', 'py-3', 'rounded', 'max-w-lg', 'mx-auto', 'mt-6', 'text-center');
    alerta.textContent = 'Error: ' + mensaje;
    formulario.appendChild(alerta);
    setTimeout(() => alerta.remove(), 3000);
}

function prepararConsulta() {
    const id = ++consultaActiva;
    const url = '/api/images?' + new URLSearchParams({
        q: terminoActivo, per_page: String(registrosPorPagina), page: String(paginaActual)
    });
    return { id, url };
}

function procesarRespuesta(respuesta) {
    if (!respuesta.ok) throw new Error('Servicio no disponible');
    return respuesta.json();
}

function procesarImagenes(datos, id) {
    if (id !== consultaActiva) return;
    if (!Array.isArray(datos.hits) || !Number.isSafeInteger(datos.totalHits) || datos.totalHits < 0) {
        throw new Error('Respuesta inválida');
    }
    totalPaginas = calcularPaginas(datos.totalHits);
    mostrarImagenes(datos.hits);
}

function mostrarFallo(id) {
    if (id !== consultaActiva) return;
    resultado.replaceChildren();
    paginacionDiv.replaceChildren();
    mostrarAlerta('No se pudo consultar Pixabay. Comprueba el servidor local y su configuración.');
}

async function buscarImagenes() {
    const { id, url } = prepararConsulta();
    try {
        const respuesta = await fetch(url, { headers: { Accept: 'application/json' } });
        const datos = await procesarRespuesta(respuesta);
        procesarImagenes(datos, id);
    } catch (error) {
        mostrarFallo(id);
    }
}

// Generador de páginas del ejercicio original.
function *crearPaginador(total) {
    for (let i = 1; i <= total; i++) yield i;
}

function calcularPaginas(total) {
    return Math.ceil(Math.min(total, 500) / registrosPorPagina);
}

function urlPixabay(value, allowedHosts) {
    if (typeof value !== 'string') return null;
    try {
        const u = new URL(value);
        return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
            allowedHosts.includes(u.hostname) ? u.href : null;
    } catch { return null; }
}

function mostrarImagenes(imagenes) {
    resultado.replaceChildren();
    paginacionDiv.replaceChildren();
    const fragment = document.createDocumentFragment();
    let count = 0;
    for (const imagen of imagenes) {
        const preview = urlPixabay(imagen?.previewURL, ['cdn.pixabay.com', 'pixabay.com']);
        const source = urlPixabay(imagen?.pageURL, ['pixabay.com', 'www.pixabay.com']);
        if (!preview || !source) continue;
        const card = document.createElement('div');
        card.className = 'w-1/2 md:w-1/3 lg:w-1/4 p-3 mb-4';
        const content = document.createElement('div');
        content.className = 'bg-white';
        const img = document.createElement('img');
        img.className = 'w-full';
        img.alt = typeof imagen.tags === 'string' ? imagen.tags : 'Imagen de Pixabay';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = preview;
        const details = document.createElement('div');
        details.className = 'p-4';
        for (const [value, label] of [[imagen.likes, 'Me Gusta'], [imagen.views, 'Veces Vista']]) {
            const p = document.createElement('p');
            p.className = 'font-bold';
            p.textContent = String(Number.isFinite(value) ? value : 0) + ' ';
            const span = document.createElement('span');
            span.className = 'font-light';
            span.textContent = label;
            p.appendChild(span);
            details.appendChild(p);
        }
        const link = document.createElement('a');
        link.className = 'block w-full bg-blue-800 hover:bg-blue-500 text-white uppercase font-bold text-center rounded mt-5 p-1';
        link.href = source;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Ver en Pixabay';
        details.appendChild(link);
        content.appendChild(img);
        content.appendChild(details);
        card.appendChild(content);
        fragment.appendChild(card);
        count++;
    }
    if (!count) {
        const message = document.createElement('p');
        message.className = 'text-center w-full text-white';
        message.textContent = 'No se encontraron imágenes.';
        fragment.appendChild(message);
    }
    resultado.appendChild(fragment);
    imprimirPaginador();
}

function imprimirPaginador() {
    iterador = crearPaginador(totalPaginas);
    for (const value of iterador) {
        const boton = document.createElement('a');
        boton.href = '#';
        boton.dataset.pagina = String(value);
        boton.textContent = String(value);
        boton.classList.add('siguiente', 'bg-yellow-400', 'px-4', 'py-1', 'mr-2', 'font-bold', 'mb-4', 'rounded');
        if (value === paginaActual) boton.setAttribute('aria-current', 'page');
        boton.onclick = e => {
            e.preventDefault();
            paginaActual = value;
            return buscarImagenes();
        };
        paginacionDiv.appendChild(boton);
    }
}
