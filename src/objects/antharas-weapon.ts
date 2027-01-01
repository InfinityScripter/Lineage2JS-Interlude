import { Bone, BufferAttribute, BufferGeometry, DataTexture, DoubleSide, LinearFilter, Vector2 } from "three";
import MeshStaticMaterial from "../materials/mesh-static-material/mesh-static-material";
import LitSkinnedMesh from "./lit-skinned-mesh";
import LocalSpaceSkeleton from "./local-space-skeleton";
import { weaponModel, type BladeKind_T, type BladeStyle_T } from "./weapon-model";

export function createBlade(kind: BladeKind_T, style: BladeStyle_T): LitSkinnedMesh {
    const { name, bone: boneName, position, uv, index, metal } = weaponModel(kind, style);
    const geometry = new BufferGeometry(), count = position.length / 3;
    const weight = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) weight[i * 4] = 1;

    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("uv", new BufferAttribute(uv, 2));
    geometry.setAttribute("skinIndex", new BufferAttribute(new Uint8Array(count * 4), 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(weight, 4));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();

    const size = new Vector2(metal[0].length, metal.length);
    const pixels = new Uint8Array(metal.flatMap(row => row.flatMap(rgb => [rgb >> 16, rgb >> 8 & 255, rgb & 255, 255])));
    const texture = new DataTexture(pixels, size.x, size.y);
    texture.magFilter = texture.minFilter = LinearFilter;
    texture.needsUpdate = true;

    const material = new MeshStaticMaterial({
        diffuse: { uniforms: { map: { texture, size } }, defines: {}, isUsingMap: true, transformType: "none" },
        opacity: null, specular: null, specularMask: null, side: DoubleSide, blendingMode: "normal",
        transparent: false, depthWrite: true, depthTest: true, visible: true
    });
    material.setActorLit();

    const mesh = new LitSkinnedMesh(geometry, material), bone = new Bone();
    mesh.name = name;
    bone.name = boneName;
    bone.visible = false;
    mesh.add(bone);
    mesh.bind(new LocalSpaceSkeleton([bone]));
    mesh.bindMode = "detached";
    mesh.skeleton.mesh = mesh;
    return mesh;
}
