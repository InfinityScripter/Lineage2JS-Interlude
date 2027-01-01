// Local Classic reference meshes. One rigid bone, coordinates in the Interlude hand frame.
// Unsigned 16-bit XYZ over each axis of the bounding box, then unsigned 16-bit triangle indices.
export const blades = {
    dagger: {
        name: "lind_shaper_m00", bone: "lind_shaper",
        origin: [-5.9445839, -4.0561795, -1.7020848], span: [27.6071663, 8.112359, 3.4041688],
        vertices: "",
        triangles: ""},
    sword: {
        name: "lind_cutter_m00", bone: "lind_cutter",
        origin: [-7.8983536, -4.402071, -3.8383846], span: [40.9236794, 7.9910488, 7.6767721],
        vertices: "",
        triangles: ""}
} as const;
