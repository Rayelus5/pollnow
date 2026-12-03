"use client";

import { useState, useCallback, type ReactNode } from "react";
import { clsx } from "clsx";
import { Ring } from "ldrs/react";
import "ldrs/react/Ring.css";
import ImageFallback from "@/components/ui/ImageFallback";

type Props = React.ImgHTMLAttributes<HTMLImageElement> & {
    skeletonClassName?: string;
    /** Qué mostrar si la imagen falla o `src` está vacío. Por defecto, <ImageFallback/>. */
    fallback?: ReactNode;
    /** Clases para el fallback por defecto (si no se pasa, hereda `skeletonClassName`). */
    fallbackClassName?: string;
    /** Mostrar el spinner durante la carga (desactívalo en miniaturas de <32px). */
    spinner?: boolean;
};

/**
 * <img> con animación de carga: muestra un skeleton con spinner Ring mientras
 * la imagen no ha cargado, luego hace fade-in. Si falla (o no hay `src`),
 * muestra un fallback (icono ImageOff proporcional). Maneja correctamente
 * imágenes cacheadas comprobando img.complete en el momento de montaje.
 *
 * IMPORTANTE: debe usarse dentro de un contenedor posicionado
 * (`relative`/`absolute`), ya que el skeleton se renderiza con `absolute inset-0`.
 */
export default function ImageWithSkeleton(props: Props) {
    const { src, fallback, fallbackClassName, skeletonClassName } = props;
    if (!src) {
        return <>{fallback ?? <ImageFallback className={fallbackClassName ?? skeletonClassName} />}</>;
    }
    // Remontar al cambiar `src`: resetea los estados loaded/error de la imagen anterior.
    return <ImageWithSkeletonInner key={String(src)} {...props} />;
}

function ImageWithSkeletonInner({
    className,
    skeletonClassName,
    fallback,
    fallbackClassName,
    spinner = true,
    onLoad,
    onError,
    alt = "",
    ...rest
}: Props) {
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState(false);

    // Maneja imágenes cacheadas: el evento load puede dispararse antes de que
    // React adjunte el handler, así que comprobamos img.complete en el montaje.
    const imgRef = useCallback((img: HTMLImageElement | null) => {
        if (!img?.complete) return;
        if (img.naturalWidth > 0) setLoaded(true);
        else if (img.currentSrc) {
            // naturalWidth 0 puede ser un fallo previo a la hidratación… o un SVG sin
            // tamaño intrínseco (p. ej. avatares DiceBear). decode() distingue ambos.
            img.decode().then(() => setLoaded(true), () => setError(true));
        }
    }, []);

    return (
        <>
            {error && (fallback ?? <ImageFallback className={fallbackClassName ?? skeletonClassName} />)}

            {!loaded && !error && (
                <div
                    aria-hidden
                    className={clsx(
                        "absolute inset-0 bg-neutral-800 flex items-center justify-center",
                        skeletonClassName,
                    )}
                >
                    {spinner && <Ring size="32" stroke="3" color="white" speed="2" />}
                </div>
            )}

            <img
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                {...rest}
                ref={imgRef}
                alt={alt}
                // Si falla, la <img> se queda (invisible) para conservar el layout cuando
                // es ella la que define el tamaño (p. ej. `aspect-[3/2]`).
                aria-hidden={error || undefined}
                className={clsx(
                    className,
                    "transition-opacity duration-500",
                    error ? "invisible" : loaded ? "opacity-100" : "opacity-0",
                )}
                onLoad={(e) => {
                    setLoaded(true);
                    onLoad?.(e);
                }}
                onError={(e) => {
                    setError(true);
                    onError?.(e);
                }}
            />
        </>
    );
}
