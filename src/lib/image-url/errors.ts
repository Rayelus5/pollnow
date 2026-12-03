// src/lib/image-url/errors.ts
//
// Error tipado del importador de imágenes. `code` es estable (lo usa la UI y
// los tests); `message`/`hint` son textos en español para el usuario.

export type ImageImportCode =
    | "BAD_REQUEST"
    | "UNAUTHORIZED"
    | "FORBIDDEN"
    | "TOO_LARGE"
    | "TOO_MANY_PIXELS"
    | "NOT_AN_IMAGE"
    | "UNSUPPORTED_FORMAT"
    | "UNSUPPORTED_SOURCE"
    | "NEEDS_SHARING"
    | "NO_IMAGE_FOUND"
    | "BLOCKED_DESTINATION"
    | "RATE_LIMITED"
    | "UPSTREAM_ERROR"
    | "TIMEOUT"
    | "STORAGE_ERROR";

const DEFAULTS: Record<ImageImportCode, { status: number; message: string }> = {
    BAD_REQUEST: { status: 400, message: "Petición no válida." },
    UNAUTHORIZED: { status: 401, message: "No autorizado." },
    FORBIDDEN: { status: 403, message: "Sin permisos sobre este evento." },
    TOO_LARGE: { status: 413, message: "La imagen es demasiado grande." },
    TOO_MANY_PIXELS: { status: 413, message: "La imagen tiene una resolución demasiado grande." },
    NOT_AN_IMAGE: { status: 415, message: "El enlace no apunta a una imagen." },
    UNSUPPORTED_FORMAT: { status: 415, message: "Formato de imagen no compatible." },
    UNSUPPORTED_SOURCE: { status: 422, message: "No se pueden importar imágenes desde este enlace." },
    NEEDS_SHARING: { status: 422, message: "La imagen es privada." },
    NO_IMAGE_FOUND: { status: 422, message: "No se ha encontrado ninguna imagen en ese enlace." },
    BLOCKED_DESTINATION: { status: 422, message: "Ese enlace no está permitido." },
    RATE_LIMITED: { status: 429, message: "Demasiadas imágenes. Espera un momento." },
    UPSTREAM_ERROR: { status: 502, message: "No se pudo descargar la imagen." },
    TIMEOUT: { status: 504, message: "La descarga de la imagen ha tardado demasiado." },
    STORAGE_ERROR: { status: 500, message: "Error al guardar la imagen." },
};

export class ImageImportError extends Error {
    readonly code: ImageImportCode;
    readonly status: number;
    readonly hint?: string;

    constructor(code: ImageImportCode, opts: { message?: string; hint?: string; cause?: unknown } = {}) {
        super(opts.message ?? DEFAULTS[code].message, opts.cause ? { cause: opts.cause } : undefined);
        this.name = "ImageImportError";
        this.code = code;
        this.status = DEFAULTS[code].status;
        this.hint = opts.hint;
    }

    toJSON() {
        return { error: this.message, code: this.code, ...(this.hint ? { hint: this.hint } : {}) };
    }
}

export const HINTS = {
    privateGoogle:
        "La foto o el álbum es privado. En Google Fotos/Drive compártelo como «Cualquier persona con el enlace» y vuelve a copiarlo.",
    heic: "Las fotos HEIC (iPhone) no son compatibles. Expórtala como JPG o haz una captura y súbela.",
    svg: "Las imágenes SVG no están permitidas. Usa JPG, PNG, WebP o GIF.",
    notImage: "Copia la dirección de la imagen (clic derecho → «Copiar dirección de imagen») o descárgala y súbela.",
    downloadUpload: "Descarga la imagen y súbela con «Subir foto».",
} as const;
