#include <math.h>
#include <stddef.h>
#include <string.h>   // -> memcpy para el caso h == 0

/**
 * Callback de progreso: recibe un porcentaje entero en [0, 100] y devuelve
 * 1 para continuar o 0 para detener el filtro. Se llama una vez por banda para
 * que la cancelación no tenga que esperar a que cambie el porcentaje.
 *
 * IMPORTANTE: con OpenMP se sigue llamando SOLO desde el hilo que invoca a
 * nlm_denoise_with_progress, nunca desde un hilo del equipo OpenMP. Rust guarda
 * estado mutable en `user_data` y no es seguro acceder a él en paralelo.
 */
typedef int (*nlm_progress_cb)(void *user_data, int percent);

/**
 * Filas procesadas por banda. Más filas => menos barreras y mejor rendimiento;
 * menos filas => cancelación más rápida y progreso más fino.
 */
#ifndef NLM_OMP_BAND_ROWS
#define NLM_OMP_BAND_ROWS 16
#endif

static int clamp(int value, int min, int max) {
    if(value < min) return min;
    if(value > max) return max;
    return value;
}

static int report_progress(nlm_progress_cb progress, void *user_data, int percent) {
    return progress != NULL ? progress(user_data, percent) : 1;
}

/*
 * src: input grayscale image in [0, 1] or [0, 255] (width * height)
 * dst: output denoised image buffer (width * height)
 * height, width: image dimensions (height goes FIRST, keep the ABI)
 * patch_radius: half-size of comparison patch (e.g., 3 -> 7x7 patch)
 * search_radius: half-size of search window (e.g., 10 -> 21x21 window)
 * h: filtering decay parameter in luma units (already NLM_H * sigma)
 * sigma: noise sigma in luma units; 2*sigma^2 is subtracted from the patch
 *        distance so two patches of the same signal under independent noise
 *        still get a weight of 1
 * progress: optional callback invoked with 0..100 as bands are completed;
 *           return 0 from it to stop early and hand back the partial result
 * user_data: opaque pointer forwarded verbatim to `progress`
 */
float* nlm_denoise_with_progress(
    const float *src,
    float *dst,
    int height,
    int width,
    int patch_radius,
    int search_radius,
    float h,
    float sigma,
    nlm_progress_cb progress,
    void *user_data
) {
    if (height <= 0 || width <= 0) {
        report_progress(progress, user_data, 100);
        return dst;
    }

    report_progress(progress, user_data, 0);

    // -> h = 0 would make inv_h2 infinite (and produce NaNs); with no noise there is nothing to filter
    if (h == 0.0f) {
        memcpy(dst, src, (size_t)height * (size_t)width * sizeof(*dst));
        report_progress(progress, user_data, 100);
        return dst;
    }

    float inv_h2 = 1.0f / (h * h); // -> Instead of dividing by (h * h), we just multiply by 1 / (h * h) for performance
    float patch_area = (2 * patch_radius + 1) * (2 * patch_radius + 1); // -> The number of pixels that the patch will cover
    float noise2 = 2.0f * sigma * sigma; // -> Expected squared difference of two noisy versions of the same patch

    // -> Procesamos bandas de filas. Dentro de cada banda, OpenMP reparte filas.
    //    El bucle de bandas es secuencial para que `progress` siga llamándose
    //    desde un único hilo (ver el comentario del typedef).
    for (int band_start = 0; band_start < height; band_start += NLM_OMP_BAND_ROWS) {
        const int band_end = band_start + NLM_OMP_BAND_ROWS < height
                           ? band_start + NLM_OMP_BAND_ROWS
                           : height;

        // -> Unknown pragmas are ignored by compilers built without OpenMP,
        //    so the file still compiles if the flags are not enabled.
        //    MSVC only implements OpenMP 2.0 and requires the canonical form
        //    `for (i = lb; i < ub; i++)`: declaring `int y` inside the `for`
        //    init is accepted by GCC/Clang but raises C3015 on Windows.
        int y;
        #pragma omp parallel for
        for (y = band_start; y < band_end; y++) {
            for (int x = 0; x < width; x++) {
                float sum_weight = 0.0f;
                float sum_values = 0.0f;

                // -> Sure we need to define some boundaries in order to stay inside the image
                float sy_min = fmax(0, y - search_radius);
                float sy_max = fmin(height - 1, y + search_radius);
                float sx_min = fmax(0, x - search_radius);
                float sx_max = fmin(width - 1, x + search_radius);

                // -> For every pixel we search a candidate inside the search_window
                for(int sy = sy_min; sy <= sy_max; sy++) {
                    for(int sx = sx_min; sx <= sx_max; sx++) {
                        float distance_cuadratic = 0.0;

                        // -> Iterating in the search radius in both directions; x & y
                        for(int py = -patch_radius; py <= patch_radius; py++) {
                            int ay = clamp(y + py, 0, height - 1);
                            int by = clamp(sy + py, 0, height - 1);

                            for(int px = -patch_radius; px <= patch_radius; px++) {
                                int ax = clamp(x + px, 0, width - 1);
                                int bx = clamp(sx + px, 0, width - 1);

                                float difference = src[ay * width + ax] - src[by * width + bx];
                                distance_cuadratic += (difference * difference);
                            }
                        }

                        // -> Calculate similarity in pixels
                        float distance_mean = distance_cuadratic / patch_area;
                        float corrected = distance_mean - noise2;
                        if (corrected < 0.0f) corrected = 0.0f;
                        float weight = expf(-corrected * inv_h2);

                        // -> Accumulating the value of candidate pixel
                        sum_weight += weight;
                        sum_values += (weight * src[sy * width + sx]);
                    }
                }

                // -> Assigning value to output image
                if (sum_weight > 0)
                    dst[y * width + x] = sum_values / sum_weight;
                else
                    dst[y * width + x] = src[y * width + x];
            }
        }

        // Se avisa al terminar la banda, desde el hilo original. Rust decide si
        // emite el evento solo cuando cambia el entero, como hasta ahora.
        int percent = (int)(((long long)band_end * 100) / height);
        if (!report_progress(progress, user_data, percent)) {
            return dst;
        }
    }

    report_progress(progress, user_data, 100);
    return dst;
}