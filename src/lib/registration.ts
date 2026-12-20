// Interruptor de emergencia: REGISTRATION_DISABLED=true cierra las altas nuevas (el login sigue funcionando).
export function registrationsDisabled(): boolean {
    return process.env.REGISTRATION_DISABLED === "true";
}

export const REGISTRATION_CLOSED_ERROR = "Registros temporalmente cerrados. Inténtalo más tarde.";
