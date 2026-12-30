// Reconoce la institución de un documento y le pone siempre el mismo nombre, venga de una orden,
// de una cotización, del nombre del archivo o de una hoja escaneada con letras sueltas.
const plano = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const ABREV = [[/\bHOSP\b/g, 'HOSPITAL'], [/\bINST\b/g, 'INSTITUTO'], [/\bNAC\b/g, 'NACIONAL'], [/\bEMERG\b|\bEMERGENCIA\b/g, 'EMERGENCIAS'], [/\bREG\b/g, 'REGIONAL'],
  [/\bDIR\b/g, 'DIRECCION'], [/\bSERV\b/g, 'SERVICIOS'], [/\bSTA\b/g, 'SANTA'], [/\bCUZCO\b/g, 'CUSCO'], [/\bENF\b/g, 'ENFERMEDADES'], [/\bCLIN\b/g, 'CLINICA']];
const norma = s => ABREV.reduce((t, [a, b]) => t.replace(a, b), plano(s).replace(/[^A-Z0-9]+/g, ' ')).replace(/\s+/g, ' ').trim();

const LUGARES = Object.fromEntries(['Amazonas', 'Áncash', 'Apurímac', 'Arequipa', 'Ayacucho', 'Bagua', 'Cajamarca', 'Callao', 'Cusco', 'Huancavelica', 'Huancayo', 'Huánuco', 'Huaraz', 'Ica', 'Jaén', 'Juliaca', 'Junín',
  'La Libertad', 'Lambayeque', 'Lima', 'Loreto', 'Madre de Dios', 'Moquegua', 'Moyobamba', 'Pasco', 'Piura', 'Puno', 'San Martín', 'Tacna', 'Tarapoto', 'Trujillo', 'Tumbes', 'Ucayali', 'Pucallpa', 'Chota', 'Chachapoyas', 'Jauja',
  'Tarma', 'Sullana', 'Paita', 'Talara', 'Chimbote', 'Abancay', 'Andahuaylas', 'Luciano Castillo'].map(l => [plano(l), l]));
const RED = { REBAGLIATI: 'Rebagliati', ALMENARA: 'Almenara', SABOGAL: 'Sabogal', AGUINAGA: 'Lambayeque', SEGUIN: 'Arequipa', LAZARTE: 'La Libertad', PRIALE: 'Junín', 'GUEVARA VELASCO': 'Cusco' };
const alt = o => Object.keys(o).sort((a, b) => b.length - a.length).join('|');
const reRed = new RegExp(`\\b(?:ESSALUD|(?:RED|RA|RAS|R A|R A S)(?: DE)?(?: (?:ASISTENCIAL|PRESTACIONAL))?)(?: (?:RED|RA|RAS|ASISTENCIAL|PRESTACIONAL|HOSPITAL|NACIONAL|DE|DEL|ALBERTO|EDGARDO|GUILLERMO))* (${alt({ ...LUGARES, ...RED })})\\b`);
const reSede = new RegExp(`\\b(${alt(RED)})\\b`), reLugar = new RegExp(`\\b(${alt(LUGARES)})\\b`);
const nombreRed = k => `Red ${RED[k] === 'Sabogal' ? 'Prestacional' : 'Asistencial'} ${RED[k] || LUGARES[k]}`;
const lugar = (t, tras) => { const m = t.slice(tras).match(reLugar) || t.match(reLugar); return m ? LUGARES[m[1]] : ''; };

// De lo más particular a lo más general. El segundo valor puede ser una función si el nombre lleva la ciudad.
const CATALOGO = [
  [/\bCEABE\b|CENTRAL DE ABASTECIMIENTO DE BIENES/, 'EsSalud CEABE'],
  [/\bINCOR\b|INSTITUTO NACIONAL CARDIOVASCULAR/, 'EsSalud INCOR'],
  [/CENTRO NACIONAL (?:DE )?SALUD RENAL/, 'EsSalud Centro Nacional de Salud Renal'],
  [/\bCENARES\b|CENTRO NACIONAL DE ABASTECIMIENTO/, 'CENARES'],
  [/MINSA MOVIL/, 'Minsa Móvil'],
  [/AMISTAD.*(?:PERU|COREA)|(?:PERU )?COREA SANTA ROSA|SANTA ROSA II 2/, 'Hospital de la Amistad Perú-Corea Santa Rosa - Piura'],
  [/MADRE NINO.*SAN BARTOLOME|(?:HOSPITAL|DOCENTE)\b.*SAN BARTOLOME|^SAN BARTOLOME/, 'Hospital Nacional Docente Madre Niño San Bartolomé'],
  [/(?:HOSPITAL|NACIONAL) .*DOS DE MAYO|^(?:DOS|2) DE MAYO/, 'Hospital Nacional Dos de Mayo'],
  [/HIPOLITO UNANUE(?!.*TACNA)/, 'Hospital Nacional Hipólito Unanue'],
  [/HIPOLITO UNANUE.*TACNA/, 'Hospital Regional Hipólito Unanue de Tacna'],
  [/LOAYZA/, 'Hospital Nacional Arzobispo Loayza'],
  [/CAYETANO HEREDIA.*PIURA|PIURA.*CAYETANO HEREDIA/, 'Hospital José Cayetano Heredia - Piura'],
  [/CAYETANO HEREDIA/, 'Hospital Cayetano Heredia'],
  [/SERGIO (?:E )?BERNALES/, 'Hospital Nacional Sergio E. Bernales'],
  [/HOSPITAL .*MARIA AUXILIADORA|^MARIA AUXILIADORA/, 'Hospital María Auxiliadora'],
  [/CASIMIRO ULLOA/, 'Hospital de Emergencias José Casimiro Ulloa'],
  [/EMERGENCIAS PEDIATRICAS?/, 'Hospital de Emergencias Pediátricas'],
  [/(?:HOSPITAL|EMERGENCIAS)\b.*VILLA EL SALVADOR|^VILLA EL SALVADOR/, 'Hospital de Emergencias Villa El Salvador'],
  [/LANFRANCO/, 'Hospital Carlos Lanfranco La Hoz'],
  [/HOSPITAL .*SAN JUAN (?:DE )?LURIGANCHO|^SAN JUAN (?:DE )?LURIGANCHO/, 'Hospital San Juan de Lurigancho'],
  [/HOSPITAL .*VITARTE|HOSPITAL (?:DE )?LIMA ESTE|^VITARTE/, 'Hospital de Lima Este - Vitarte'],
  [/HOSPITAL .*HUAYCAN/, 'Hospital de Huaycán'],
  [/HOSPITAL .*SAN JOSE.*CALLAO|CALLAO.*HOSPITAL .*SAN JOSE/, 'Hospital San José - Callao'],
  [/HOSPITAL .*SAN JOSE.*CHINCHA/, 'Hospital San José de Chincha'],
  [/HOSPITAL .*VENTANILLA/, 'Hospital de Ventanilla'],
  [/DANIEL (?:A |ALCIDES )?CARRION|HOSPITAL (?:REGIONAL )?CARRION/, t => `Hospital Daniel Alcides Carrión${/HUANCAYO|JUNIN/.test(t) ? ' - Huancayo' : /PASCO/.test(t) ? ' - Pasco' : ' - Callao'}`],
  [/LARCO HERRERA/, 'Hospital Víctor Larco Herrera'],
  [/HERMILIO VALDIZAN/, t => /HUANUCO|REGIONAL/.test(t) ? 'Hospital Regional Hermilio Valdizán - Huánuco' : 'Hospital Hermilio Valdizán'],
  [/HONORIO DELGADO(?!.*NOGUCHI)/, 'Hospital Regional Honorio Delgado - Arequipa'],
  [/NOGUCHI|INSTITUTO NACIONAL DE SALUD MENTAL/, 'Instituto Nacional de Salud Mental'],
  [/GOYENECHE/, 'Hospital Goyeneche - Arequipa'],
  [/HOSPITAL .*MAJES/, 'Hospital Central de Majes'],
  [/HOSPITAL .*(?:HUACHO|HUAURA)/, 'Hospital de Huacho'],
  [/HOSPITAL .*BARRANCA/, 'Hospital de Barranca'],
  [/HOSPITAL .*(?:CANETE|REZOLA)/, 'Hospital Rezola - Cañete'],
  [/HOSPITAL .*(?:HUARAL|SAN JUAN BAUTISTA)/, 'Hospital de Huaral'],
  [/HOSPITAL .*(?:CHANCAY)/, 'Hospital de Chancay'],
  [/HOSPITAL .*ANDAHUAYLAS/, 'Hospital Subregional de Andahuaylas'],
  [/HOSPITAL .*BELEN/, t => `Hospital Belén${lugar(t, t.indexOf('BELEN')) ? ' de ' + lugar(t, t.indexOf('BELEN')) : ''}`],
  [/ANTONIO LORENA/, 'Hospital Antonio Lorena - Cusco'],
  [/HOSPITAL .*LAS MERCEDES/, 'Hospital Las Mercedes'],
  [/ELEAZAR GUZMAN/, 'Hospital Eleazar Guzmán Barrón'],
  [/HOSPITAL .*LA CALETA/, 'Hospital La Caleta'],
  [/VICTOR RAMOS GUARDIA/, 'Hospital Víctor Ramos Guardia'],
  [/HOSPITAL .*SANTA ROSA(?!.*(?:MALDONADO|MADRE DE DIOS))/, 'Hospital Santa Rosa'],
  [/HOSPITAL .*SANTA ROSA/, 'Hospital Santa Rosa - Puerto Maldonado'],
  [/(?:SALUD DEL NINO|INSTITUTO.* NINO|\bINSN\b).*BORJA/, 'Instituto Nacional de Salud del Niño - San Borja'],
  [/(?:SALUD DEL NINO|INSTITUTO.* NINO|\bINSN\b).*BRENA/, 'Instituto Nacional de Salud del Niño - Breña'],
  // Sin sede escrita es el de Breña: ese es su nombre oficial. Solo cede ante otra fuente que sí diga la sede
  [/INSTITUTO NACIONAL (?:DE )?SALUD DEL NINO|\bINSN\b/, 'Instituto Nacional de Salud del Niño - Breña', 'floja'],
  [/MATERNO PERINATAL|\bINMP\b/, 'Instituto Nacional Materno Perinatal'],
  [/\bIREN\b.*\b(NORTE|CENTRO|SUR|ORIENTE)\b|INSTITUTO REGIONAL .*NEOPLASICAS.*\b(NORTE|CENTRO|SUR|ORIENTE)\b/, (t, m) => { const z = (m[1] || m[2]).toLowerCase(); return 'IREN ' + z[0].toUpperCase() + z.slice(1); }],
  [/INSTITUTO (?!REGIONAL).*NEOPLASICAS?|^INEN\b/, 'Instituto Nacional de Enfermedades Neoplásicas'],
  [/INSTITUTO REGIONAL DE OFTALMOLOGIA/, 'Instituto Regional de Oftalmología'],
  [/INSTITUTO .*OFTALMOLOGIA/, 'Instituto Nacional de Oftalmología'],
  [/INSTITUTO .*NEUROLOGICAS?/, 'Instituto Nacional de Ciencias Neurológicas'],
  [/INSTITUTO NACIONAL DE REHABILITACION/, 'Instituto Nacional de Rehabilitación'],
  [/(?:\bINPE\b|PENITENCIARIO)(?:.*\b(ORIENTE|NORTE|SUR ORIENTE|SUR|CENTRO|LIMA|ALTIPLANO|NOR ORIENTE)\b)?/, (t, m) => 'INPE' + (m[1] ? ' ' + m[1].toLowerCase().replace(/(^| )./g, x => x.toUpperCase()) : '')],
  [/\bUTES (?:N )?(?:NO? ?)?0?6\b/, 'UTES 6 Trujillo'],
  [/(?:\bDIRIS|REDES INTEGRADAS DE SALUD)(?: DE)? (?:LIMA )?(NORTE|SUR|ESTE|CENTRO)\b/, (t, m) => 'DIRIS Lima ' + m[1][0] + m[1].slice(1).toLowerCase()],
  [reRed, (t, m) => nombreRed(m[1])],
  [reSede, (t, m) => nombreRed(m[1])],
  [/\b(?:DIRESA|DIRECCION REGIONAL (?:DE )?SALUD|DIRECCION SUB ?REGIONAL (?:DE )?SALUD|REGION AMAZONAS SALUD)\b/, (t, m) => { const l = /BAGUA/.test(t) ? 'Bagua' : lugar(t, m.index); return l && 'DIRESA ' + l; }],
  [/\b(?:GERESA|GERENCIA REGIONAL (?:DE )?SALUD)\b/, (t, m) => { const l = lugar(t, m.index); return l && 'GERESA ' + l; }],
  [/HOSPITAL (?:II |III |IV )?REGIONAL (?:DOCENTE )?(?:MATERNO INFANTIL )?(?:DE |DEL |EL )*/, (t, m) => { const l = t.slice(m.index + m[0].length).match(new RegExp('^' + reLugar.source.slice(2))); return l && 'Hospital Regional de ' + LUGARES[l[1]]; }],
  [/^(?:\d+ )?MINISTERIO DE SALUD(?: MINSA)?$/, 'Ministerio de Salud'],
];

// {nombre, floja} si es una institución conocida; null si no
export function conocido(s) {
  const t = norma(s); if (!t) return null;
  for (const [re, nom, floja] of CATALOGO) {
    const m = t.match(re), n = m && (typeof nom === 'function' ? nom(t, m) : nom);
    if (n) return { nombre: n, floja: Boolean(floja) };
  }
  return null;
}

// Instituciones que no están en la lista: se quitan códigos y restos de la lectura, y se escriben con mayúsculas y tildes
const TILDES = Object.fromEntries('Clínica Dirección Región Pediátricas Neoplásicas Oftalmología Neurológicas Perú José María Martín Ramón Ángel Jesús Tomás Hipólito Víctor Belén Básicos Médico Médica Médicos Policía Marina Aérea Fuerza Ejército Logística Gestión Atención Unión Ascensión Concepción Cañete Niño Peñas Ancón Pacífico Junín Huánuco Jaén Áncash Apurímac Oyón'.split(' ').map(p => [plano(p), p]));
const MENORES = /^(?:de|del|la|las|los|el|y|e|en|para|al)$/i;
export function limpiarNombre(s) {
  const t = (s || '').replace(/[_|"“”*]+/g, ' ').replace(/\bS\/?P\b.*$/i, '').replace(/^[\s\d.:,;-]+/, '').replace(/\s*-?\s*\bMINSA\b\s*$/i, '')
    .replace(/(?:\s+(?:\S*\d{4,}\S*|[0-3]?\d))+\s*$/, '').replace(/\bRED\s+SALUD\b/i, 'Red de Salud').replace(/\s+/g, ' ').replace(/[\s.,;:–-]+$/, '').trim();
  const palabras = t.split(' '), gritado = !/[a-záéíóúñ]/.test(t.replace('Red de Salud', '')) || !/[A-ZÁÉÍÓÚÑ]/.test(t);
  return palabras.map((p, i) => {
    const k = plano(p); if (TILDES[k]) return TILDES[k];
    if (/^HOSP\.?$/.test(k)) return 'Hospital'; if (/^INST\.?$/.test(k)) return 'Instituto';
    if (MENORES.test(p)) return i ? p.toLowerCase() : p[0].toUpperCase() + p.slice(1).toLowerCase();
    if (/^(?:I|II|III|IV|V|VI|SAC|EIRL|PNP|FAP|UTES)$/.test(k) || /^(?:\w\.){2,}\w?\.?$/.test(p)) return p.toUpperCase();
    return gritado ? p.toLowerCase().replace(/(^|[-(.])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : p[0].toUpperCase() + p.slice(1);
  }).join(' ');
}

const INSTITUCION = /hospital|hosp\b|\bred\b|instituto|clinica|direcci|\bdiris\b|\bdiresa\b|\bgeresa\b|essalud|sanidad|\biren\b|\bminsa\b|centro nacional|gerencia regional|ministerio|municipalidad|autoridad|penitenciario|\butes\b|\bcenares\b|\bceabe\b/;
const deNombre = a => { const m = (a || '').replace(/\.(?:pdf|xlsx)$/i, '').match(/^(\D.*?)\s*(?:\(\s*\d|\b\d{1,2}\s*,\s*\d{3}\b|\bO\s*\/?\s*C\b|\bcarta\b|\bcot(?:izaci[oó]n)?\b)/i); return m ? m[1].trim() : ''; };

// Lugares del documento donde se escribe el cliente, del más confiable al menos
function enDocumento(filas, orden) {
  const c = [], pon = s => { if (s && s.trim().length > 3) c.push(s.trim()); };
  if (orden) {
    // EsSalud: "32H0 - RAS. Loreto - Hospitalaria"
    for (const f of filas) { const m = f.match(/\b\d{2}[A-Z0-9]{2}\s*[-–]\s*(R\.?\s?A\.?\s?S?\.?\s.*)/i); if (m) pon(m[1].replace(/[-–\s]*hospitalaria.*$/i, '')); }
  }
  for (const [i, f] of filas.entries()) if (/^se[ñn]or(?:es)?\b/i.test(f)) {
    pon(f.replace(/^se[ñn]or(?:es)?\s*[:.]?\s*/i, '').replace(/\b(?:cot|u\.?\s?m\b|nro|ruc).*$/i, ''));
    for (const g of filas.slice(i + 1, i + 4)) if (INSTITUCION.test(plano(g).toLowerCase())) pon(g.replace(/\s+(?:cot|u\.?\s?m\.?|fecha|nro)\b.*$/i, ''));
    break;
  }
  return c;
}

/** Nombre definitivo del cliente. `ejecutora` es el texto de "Unidad ejecutora" en las órdenes del Estado. */
export function leerHospital(lineas, archivo, { orden = false, ejecutora = '', imagen = false } = {}) {
  const filas = lineas.map(l => l.join(' ').replace(/\s+/g, ' ').trim()), arch = deNombre(archivo), base = (archivo || '').replace(/\.(?:pdf|xlsx)$/i, '');
  const doc = [ejecutora, ...enDocumento(filas, orden)].filter(Boolean);
  const delDoc = doc.map(conocido).filter(Boolean).sort((a, b) => a.floja - b.floja)[0], delArch = conocido(arch) || conocido(base) || conocido('hospital ' + (arch || base));
  // La orden manda por lo que trae impreso; en la cotización, el nombre que se le puso al archivo
  const [a, b] = orden ? [delDoc, delArch] : [delArch, delDoc];
  if (a && !(a.floja && b && !b.floja && /Niño/.test(b.nombre))) return a.nombre;
  if (b) return b.nombre;
  const propio = limpiarNombre(arch), escrito = doc.map(limpiarNombre).find(s => s.length >= 6 && INSTITUCION.test(plano(s).toLowerCase())) || '';
  if (orden && !imagen && escrito) return escrito;
  if (propio.length >= 3) return propio;
  if (escrito) return escrito;
  for (const f of filas.slice(0, 40)) if (INSTITUCION.test(plano(f).toLowerCase())) { const k = conocido(f); if (k) return k.nombre; }
  return '';
}
