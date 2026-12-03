import { ImageOff } from "lucide-react";
import { clsx } from "clsx";

/**
 * Placeholder para imágenes que no cargan o no existen: icono `ImageOff`
 * neutro centrado, cuyo tamaño es proporcional al contenedor (40% del ancho,
 * máx. 3rem) para que se vea bien tanto en chips de 16px como en tarjetas.
 *
 * Se posiciona con `absolute inset-0`: el padre debe ser `relative`/`absolute`.
 */
export default function ImageFallback({
    className,
    iconClassName,
    label = "Imagen no disponible",
}: {
    className?: string;
    iconClassName?: string;
    label?: string;
}) {
    return (
        <div
            role="img"
            aria-label={label}
            className={clsx(
                "absolute inset-0 @container flex items-center justify-center bg-neutral-800 text-neutral-500",
                className,
            )}
        >
            <ImageOff
                aria-hidden
                strokeWidth={1.5}
                className={clsx("size-[min(40cqi,3rem)] shrink-0", iconClassName)}
            />
        </div>
    );
}
