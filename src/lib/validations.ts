import { z } from "zod";

// Lista de dominios de email temporales/basura para bloquear
const DISPOSABLE_DOMAINS = [
    "yopmail.com",
    "tempmail.com",
    "guerrillamail.com",
    "10minutemail.com",
    "mailinator.com",
    "throwawaymail.com",
    "sharklasers.com",
    "amtyz.my.id",
    "euploading.com"
];

// Proveedores de correo aceptados para registros nuevos
const ALLOWED_EMAIL_DOMAINS = new Set([
    "gmail.com", "googlemail.com",
    "outlook.com", "outlook.es", "hotmail.com", "hotmail.es", "live.com", "live.es", "msn.com",
    "yahoo.com", "yahoo.es", "ymail.com",
    "icloud.com", "me.com", "mac.com",
    "proton.me", "protonmail.com", "pm.me",
    "gmx.com", "gmx.es", "gmx.net",
    "aol.com", "zoho.com", "tutanota.com", "tuta.io", "yandex.com",
]);

// true si el email pertenece a un dominio temporal (o subdominio de uno)
export function isDisposableEmail(email: string | null | undefined): boolean {
    const domain = email?.split("@")[1]?.trim().toLowerCase();
    if (!domain) return false;
    return DISPOSABLE_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// true si el email es de un proveedor aceptado (dominio exacto, sin subdominios)
export function isAllowedEmailDomain(email: string | null | undefined): boolean {
    const domain = email?.split("@")[1]?.trim().toLowerCase();
    if (!domain || isDisposableEmail(email)) return false;
    return ALLOWED_EMAIL_DOMAINS.has(domain);
}

export const EMAIL_DOMAIN_ERROR = "Usa un correo de un proveedor habitual (Gmail, Outlook, Proton…).";

// Forma canónica del buzón: sin alias (+...) y, en Gmail, sin puntos.
// Sirve para detectar varias cuentas sobre el mismo buzón real.
export function normalizeEmail(email: string): string {
    const [rawLocal = "", rawDomain = ""] = email.trim().toLowerCase().split("@");
    let local = rawLocal.split("+")[0];
    let domain = rawDomain;
    if (domain === "gmail.com" || domain === "googlemail.com") {
        local = local.replace(/\./g, "");
        domain = "gmail.com";
    }
    return `${local}@${domain}`;
}

export function hasEmailAlias(email: string | null | undefined): boolean {
    return (email?.split("@")[0] ?? "").includes("+");
}

export const EMAIL_ALIAS_ERROR = "Usa tu dirección principal, sin alias (+).";

// Validador de Email Seguro
export const emailSchema = z
    .string()
    .email("Introduce un email válido")
    .refine((email) => {
        return isAllowedEmailDomain(email);
    }, { message: EMAIL_DOMAIN_ERROR })
    .refine((email) => !hasEmailAlias(email), { message: EMAIL_ALIAS_ERROR });

// Validador de Contraseña Fuerte
// - Mínimo 8 caracteres
// - Al menos una mayúscula
// - Al menos un número
// - Al menos un símbolo especial
export const passwordSchema = z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .regex(/[A-Z]/, "Debe contener al menos una letra mayúscula")
    .regex(/[0-9]/, "Debe contener al menos un número")
    .regex(/[^a-zA-Z0-9]/, "Debe contener al menos un símbolo especial (@$!%*?&)");

// Validador de Nombre de Usuario (Solo a-z, números)
export const usernameSchema = z
    .string()
    .min(3, "Mínimo 3 caracteres")
    .max(20, "Máximo 20 caracteres")
    .regex(/^[a-z0-9]+$/, "Solo letras minúsculas y números (sin espacios ni acentos)");

// Esquema completo de Registro
export const registerSchema = z.object({
    name: z.string().min(2, "El nombre es requerido"),
    email: emailSchema,
    password: passwordSchema,
});