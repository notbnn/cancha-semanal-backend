import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

export const publicEventosRouter = Router();

// Lo que ve el invitado nunca incluye adminToken — esa es la frontera de
// seguridad de todo este backend (ver comentario en schema.prisma).
function aVistaPublica(evento: {
  id: string;
  slug: string;
  fecha: Date;
  nombreCancha: string | null;
  qrUrl: string | null;
  horaFin: string | null;
  ubicacionUrl: string | null;
  estado: string;
  creadoEn: Date;
  titulo: string | null;
  pedirCarnet: boolean;
  pedirPlaca: boolean;
}) {
  const { id, slug, fecha, nombreCancha, qrUrl, horaFin, ubicacionUrl, estado, creadoEn, titulo, pedirCarnet, pedirPlaca } = evento;
  return { id, slug, fecha, nombreCancha, qrUrl, horaFin, ubicacionUrl, estado, creadoEn, titulo, pedirCarnet, pedirPlaca };
}

// Teléfono boliviano: empieza con 6 o 7 (celulares), 8 dígitos en total.
const TELEFONO_BOLIVIA = /^[67]\d{7}$/;
const METODOS_PAGO_VALIDOS = ["qr", "efectivo"];

// GET /api/public/eventos/:slug — lo que abre el invitado desde el link
// de WhatsApp: fecha, cancha, QR y si todavía se puede confirmar.
publicEventosRouter.get("/:slug", async (req, res) => {
  const evento = await prisma.evento.findUnique({
    where: { slug: req.params.slug },
  });

  if (!evento) {
    return res.status(404).json({ error: "Evento no encontrado" });
  }

  return res.json(aVistaPublica(evento));
});

// GET /api/public/eventos/telefono/:telefono — busca si este número ya
// confirmó antes (en cualquier partido), para sugerirle el mismo nombre en
// vez de pedírselo de nuevo cada semana. No está scoped a un evento en
// particular: por ahora es una sola base de invitados para todo Cancha
// Cash (todavía no hay organizadores separados — ver §objetivo de cuentas
// de usuario en la monografía).
publicEventosRouter.get("/telefono/:telefono", async (req, res) => {
  const telefono = req.params.telefono.trim();

  if (!TELEFONO_BOLIVIA.test(telefono)) {
    return res.status(400).json({
      error: "telefono inválido: tiene que empezar con 6 o 7 y tener 8 dígitos",
    });
  }

  const ultima = await prisma.confirmacion.findFirst({
    where: { telefono },
    orderBy: { creadoEn: "desc" },
    select: { nombreInvitado: true },
  });

  return res.json({ nombreInvitado: ultima?.nombreInvitado ?? null });
});

// GET /api/public/eventos/:slug/confirmaciones — lista pública de quién ya
// confirmó. Solo nombres (sin teléfono ni IP): eso es privado, solo lo ve
// el organizador desde la app vía el endpoint de admin en eventos.ts.
publicEventosRouter.get("/:slug/confirmaciones", async (req, res) => {
  const evento = await prisma.evento.findUnique({
    where: { slug: req.params.slug },
  });

  if (!evento) {
    return res.status(404).json({ error: "Evento no encontrado" });
  }

  const confirmaciones = await prisma.confirmacion.findMany({
    where: { eventoId: evento.id },
    orderBy: { creadoEn: "asc" },
    select: { nombreInvitado: true, creadoEn: true, pagado: true },
  });

  return res.json(confirmaciones);
});

// POST /api/public/eventos/:slug/confirmar — el invitado confirma que va.
// Sin auth (es público), pero valida que el evento siga abierto.
publicEventosRouter.post("/:slug/confirmar", async (req, res) => {
  const { nombreInvitado, telefono, metodoPago, carnet, carnetExtension, placa } = req.body ?? {};

  if (!nombreInvitado || typeof nombreInvitado !== "string" || !nombreInvitado.trim()) {
    return res.status(400).json({ error: "nombreInvitado es obligatorio" });
  }
  if (typeof telefono !== "string" || !TELEFONO_BOLIVIA.test(telefono.trim())) {
    return res.status(400).json({
      error: "telefono es obligatorio: tiene que empezar con 6 o 7 y tener 8 dígitos",
    });
  }
  if (typeof metodoPago !== "string" || !METODOS_PAGO_VALIDOS.includes(metodoPago)) {
    return res.status(400).json({
      error: 'metodoPago es obligatorio: tiene que ser "qr" o "efectivo"',
    });
  }
  // La extensión (sigla de departamento) siempre es opcional, incluso
  // cuando el evento exige carnet — se valida solo que, si viene, sea texto.
  if (carnetExtension !== undefined && carnetExtension !== null && typeof carnetExtension !== "string") {
    return res.status(400).json({ error: "carnetExtension tiene que ser texto" });
  }
  // La placa es siempre opcional del lado del servidor — el "¿vas a ir en
  // auto?" es puramente una bisagra de UI en la web, acá solo importa si
  // mandaron una placa o no.
  if (placa !== undefined && placa !== null && typeof placa !== "string") {
    return res.status(400).json({ error: "placa tiene que ser texto" });
  }

  const evento = await prisma.evento.findUnique({
    where: { slug: req.params.slug },
  });

  if (!evento) {
    return res.status(404).json({ error: "Evento no encontrado" });
  }
  if (evento.estado !== "abierto") {
    return res.status(409).json({ error: "Este evento ya no acepta confirmaciones" });
  }
  // El carnet solo es obligatorio si este partido en particular lo pide
  // (checkbox del organizador al crear el evento) — el resto de los
  // partidos siguen sin pedirlo, como siempre.
  if (evento.pedirCarnet && (!carnet || typeof carnet !== "string" || !carnet.trim())) {
    return res.status(400).json({ error: "carnet es obligatorio para este partido" });
  }

  const telefonoLimpio = telefono.trim();

  // Chequeo explicito ademas del constraint de la base: da un mensaje
  // mas claro que dejar que reviente el P2002 en el caso normal (sin
  // condicion de carrera).
  const yaConfirmo = await prisma.confirmacion.findFirst({
    where: { eventoId: evento.id, telefono: telefonoLimpio },
  });
  if (yaConfirmo) {
    return res.status(409).json({
      error: "Ya confirmaste con este número para este partido",
      codigo: "ya_confirmado",
    });
  }

  try {
    const confirmacion = await prisma.confirmacion.create({
      data: {
        eventoId: evento.id,
        nombreInvitado: nombreInvitado.trim(),
        telefono: telefonoLimpio,
        metodoPago,
        carnet: carnet && typeof carnet === "string" ? carnet.trim() : null,
        carnetExtension:
          carnetExtension && typeof carnetExtension === "string" ? carnetExtension.trim() : null,
        placa: placa && typeof placa === "string" ? placa.trim() : null,
        ipOrigen: req.ip,
      },
    });

    return res.status(201).json(confirmacion);
  } catch (err) {
    // Red de seguridad por si dos confirmaciones con el mismo telefono
    // llegan casi al mismo tiempo (condicion de carrera) — el constraint
    // @@unique de la base las frena aunque el chequeo de arriba no llegue.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return res.status(409).json({
        error: "Ya confirmaste con este número para este partido",
        codigo: "ya_confirmado",
      });
    }
    throw err;
  }
});

// PATCH /api/public/eventos/:slug/confirmar — el propio invitado corrige
// su nombre (ej. error de tipeo) sin pasar por el organizador. Se
// identifica únicamente por teléfono, igual que el resto del flujo
// público — no hay cuentas ni login. A propósito no valida el estado del
// evento: es una corrección de datos de una confirmación que ya existe,
// no una confirmación nueva, así que se permite aunque el partido ya esté
// cerrado.
publicEventosRouter.patch("/:slug/confirmar", async (req, res) => {
  const { telefono, nombreInvitado } = req.body ?? {};

  if (typeof telefono !== "string" || !TELEFONO_BOLIVIA.test(telefono.trim())) {
    return res.status(400).json({
      error: "telefono es obligatorio: tiene que empezar con 6 o 7 y tener 8 dígitos",
    });
  }
  if (!nombreInvitado || typeof nombreInvitado !== "string" || !nombreInvitado.trim()) {
    return res.status(400).json({ error: "nombreInvitado es obligatorio" });
  }

  const evento = await prisma.evento.findUnique({
    where: { slug: req.params.slug },
  });
  if (!evento) {
    return res.status(404).json({ error: "Evento no encontrado" });
  }

  const confirmacion = await prisma.confirmacion.findFirst({
    where: { eventoId: evento.id, telefono: telefono.trim() },
  });
  if (!confirmacion) {
    return res.status(404).json({
      error: "No encontramos una confirmación tuya para este partido con ese número",
    });
  }

  const actualizada = await prisma.confirmacion.update({
    where: { id: confirmacion.id },
    data: { nombreInvitado: nombreInvitado.trim() },
  });

  return res.json(actualizada);
});