import { Vector3, Vector4 } from "three";
import { particleFields, type SpriteParticles } from "three-wasm/Particles";

type ParticleVector_T = { state: SpriteParticles, offset: number };

function particleVectorPrototype(prototype: object, axes: string) {
    const vector = Object.create(prototype);
    for (let i = 0; i < axes.length; i++) {
        Object.defineProperty(vector, axes[i], {
            get(this: ParticleVector_T) { return this.state.values[this.offset + i]; },
            set(this: ParticleVector_T, value: number) { this.state.values[this.offset + i] = value; }
        });
    }
    return vector;
}

const vector3 = particleVectorPrototype(Vector3.prototype, "xyz");
const vector4 = particleVectorPrototype(Vector4.prototype, "xyzw");
const fields = ["flags", "time", "maxLifetime", "subdivision"] as const;
const vectors = ["position", "velocity", "oldLocation", "scale", "startSize", "velocityMultiplier", "colorMultiplier", "color", "startSpin", "spinsPerSecond", "acceleration", "startLocation", "revolutionCenter"] as const;
type SpriteFields_T = Record<typeof fields[number], number> & Record<Exclude<typeof vectors[number], "color">, Vector3> & { color: Vector4 };

// Share the accessors across bursts. The backing view can change when the emitter is released.
const scalars: PropertyDescriptorMap = {};
for (const field of fields) {
    const index = particleFields[field];
    scalars[field] = {
        get(this: ParticleVector_T) { return this.state.values[this.offset + index]; },
        set(this: ParticleVector_T, value: number) { this.state.values[this.offset + index] = value; }
    };
}

export function bindSpriteParticle<T extends object>(local: T, state: SpriteParticles, index: number): T & SpriteFields_T {
    const particle = local as T & SpriteFields_T & ParticleVector_T;
    const values = state.values, offset = index * particleFields.stride;
    const initialized = !!particle.position;
    if (initialized) {
        for (const field of fields) values[offset + particleFields[field]] = particle[field];
    } else {
        // SpriteParticles zeroes each slot. Vector4's default alpha is the sole nonzero component.
        values[offset + particleFields.color + 3] = 1;
    }
    particle.state = state;
    particle.offset = offset;
    Object.defineProperties(particle, scalars);
    for (const field of vectors) {
        const at = offset + particleFields[field];
        if (initialized) particle[field].toArray(values, at);
        const view = Object.create(field === "color" ? vector4 : vector3);
        view.state = state;
        view.offset = at;
        particle[field] = view;
    }
    return particle;
}
