// Local Classic reference meshes. One rigid bone, coordinates in the Interlude hand frame.
// Unsigned 16-bit XYZ over each axis of the bounding box, then unsigned 16-bit triangle indices.
export const blades = {
    dagger: {
        name: "antaras_shaper_m00", bone: "box002",
        origin: [-8.3796339, -1.5193906, -0.7357795], span: [26.4544325, 6.0704141, 1.628814],
        vertices: "",
        triangles: ""},
    sword: {
        name: "antaras_buster_m00", bone: "objobject02",
        origin: [-11.9519749, -3.5557787, -0.79957], span: [39.9628372, 7.1105018, 1.599148],
        vertices: "",
        triangles: ""}
} as const;
