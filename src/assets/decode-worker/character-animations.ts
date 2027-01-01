import type { IKeyframeDecodeInfo_T, ISkinnedMeshObjectDecodeInfo } from "@l2js/engine/contracts/skeletal-mesh";

type PackedAnimations_T = NonNullable<ISkinnedMeshObjectDecodeInfo["packedAnimations"]>;

// Only the worker reply is compact. A saved character and the worker's cached
// source still have the original tracks, including any attached equipment.
export function packCharacterAnimations(actor: ISkinnedMeshObjectDecodeInfo): ISkinnedMeshObjectDecodeInfo {
    const channels: PackedAnimations_T["channels"] = [], clips: PackedAnimations_T["clips"] = {};
    const byName = new Map<string, number>();

    for (const [name, tracks] of Object.entries(actor.animations)) {
        const ranges = new Uint32Array(tracks.length * 3);
        let size = 0;
        for (const track of tracks) size += track.times.length + track.values.length;

        const samples = new Float32Array(size);
        let offset = 0, index = 0;
        for (const track of tracks) {
            const key = track.type + ":" + track.name;
            let channel = byName.get(key);
            if (channel === undefined) {
                channel = channels.length;
                channels.push({ name: track.name, type: track.type });
                byName.set(key, channel);
            }

            ranges[index++] = channel;
            ranges[index++] = track.times.length;
            ranges[index++] = track.values.length;
            samples.set(track.times, offset);
            offset += track.times.length;
            samples.set(track.values, offset);
            offset += track.values.length;
        }
        clips[name] = { ranges, samples };
    }

    return { ...actor, animations: {}, packedAnimations: { channels, clips } };
}

export function readCharacterTracks(packed: PackedAnimations_T, name: string): IKeyframeDecodeInfo_T[] {
    const { ranges, samples } = packed.clips[name];
    const tracks: IKeyframeDecodeInfo_T[] = [];

    let offset = 0;
    for (let i = 0; i < ranges.length; i += 3) {
        const channel = packed.channels[ranges[i]];
        const middle = offset + ranges[i + 1], end = middle + ranges[i + 2];
        tracks.push({ name: channel.name, type: channel.type, times: samples.subarray(offset, middle), values: samples.subarray(middle, end) });
        offset = end;
    }
    return tracks;
}
