#include <math.h>

static int clamp(int value, int min, int max) {
    if(value < min) return min;
    if(value > max) return max;
    return value;
}

/*
 * src: input grayscale image in [0, 1] or [0, 255] (width * height)
 * dst: output denoised image buffer (width * height)
 * width, height: image dimensions
 * patch_radius: half-size of comparison patch (e.g., 3 -> 7x7 patch)
 * search_radius: half-size of search window (e.g., 10 -> 21x21 window)
 * h: filtering decay parameter (scale with noise level)
 */
float* nlm_denoise(
    const float *src,
    float *dst,
    int height,
    int width,
    int patch_radius,
    int search_radius,
    float h
) {
    // -> h = 0 would make inv_h2 infinite (and produce NaNs); with no noise there is nothing to filter
    if (h == 0.0f) {
        for (int i = 0; i < height * width; i++) {
            dst[i] = src[i];
        }
        return dst;
    }

    float inv_h2 = 1.0f / (h * h); // -> Instead of dividing by (h * h), we just multiply by 1 / (h * h) for performance
    float patch_area = (2 * patch_radius + 1) * (2 * patch_radius + 1); // -> The number of pixels that the patch will cover

    // -> Iterating every pixel of the picture
    for(int y = 0; y < height; y++) {
        for(int x = 0; x < width; x++) {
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
                    float weight = expf(-distance_mean * inv_h2);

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
    return dst;
}