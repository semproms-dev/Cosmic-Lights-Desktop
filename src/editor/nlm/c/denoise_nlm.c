




/*
 * src: input grayscale image in [0, 1] or [0, 255] (width * height)
 * dst: output denoised image buffer (width * height)
 * width, height: image dimensions
 * patch_radius: half-size of comparison patch (e.g., 3 -> 7x7 patch)
 * search_radius: half-size of search window (e.g., 10 -> 21x21 window)
 * h: filtering decay parameter (scale with noise level)
 */
void nlm_denoise(
    const float *src,
    float *dst,
    int height,
    int width,
    int patch_radius,
    int search_radius,
    float h
) {

}

/*
ALGORITMO NLM_Denoise(ImagenEntrada, ancho, alto, radio_parche, radio_busqueda, h)
    INICIO
        CREAR ImagenSalida de tamaño (ancho x alto)
        inv_h2 <- 1.0 / (h * h)
        area_parche <- (2 * radio_parche + 1) * (2 * radio_parche + 1)

        // 1. Recorrer cada píxel de la imagen objetivo
        PARA y DESDE 0 HASTA alto - 1 HACER
            PARA x DESDE 0 HASTA ancho - 1 HACER
                suma_pesos <- 0.0
                suma_valores <- 0.0

                // Definir los límites de la ventana de búsqueda sin salirse de la imagen
                sy_min <- MAX(0, y - radio_busqueda)
                sy_max <- MIN(alto - 1, y + radio_busqueda)
                sx_min <- MAX(0, x - radio_busqueda)
                sx_max <- MIN(ancho - 1, x + radio_busqueda)

                // 2. Recorrer cada píxel candidato dentro de la ventana de búsqueda
                PARA sy DESDE sy_min HASTA sy_max HACER
                    PARA sx DESDE sx_min HASTA sx_max HACER
                        distancia_cuadrada <- 0.0

                        // 3. Comparar el vecindario (parche) alrededor de (x, y) con el de (sx, sy)
                        PARA py DESDE -radio_parche HASTA radio_parche HACER
                            ay <- LIMITAR(y + py, 0, alto - 1)
                            by <- LIMITAR(sy + py, 0, alto - 1)

                            PARA px DESDE -radio_parche HASTA radio_parche HACER
                                ax <- LIMITAR(x + px, 0, ancho - 1)
                                bx <- LIMITAR(sx + px, 0, ancho - 1)

                                diferencia <- ImagenEntrada[ay][ax] - ImagenEntrada[by][bx]
                                distancia_cuadrada <- distancia_cuadrada + (diferencia * diferencia)
                            FIN PARA
                        FIN PARA

                        // 4. Calcular el peso de similitud entre ambos parches
                        distancia_media <- distancia_cuadrada / area_parche
                        peso <- EXP(-distancia_media * inv_h2)

                        // 5. Acumular el valor ponderado del píxel candidato
                        suma_pesos <- suma_pesos + peso
                        suma_valores <- suma_valores + (peso * ImagenEntrada[sy][sx])
                    FIN PARA
                FIN PARA

                // 6. Normalizar y asignar el nuevo valor al píxel de salida
                SI suma_pesos > 0 ENTONCES
                    ImagenSalida[y][x] <- suma_valores / suma_pesos
                SINO
                    ImagenSalida[y][x] <- ImagenEntrada[y][x]
                FIN SI
            FIN PARA
        FIN PARA

        DEVOLVER ImagenSalida
    FIN

*/