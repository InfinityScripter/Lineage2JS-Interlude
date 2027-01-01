export function isAutoShot(id: number) { // NCConsole 0x1006e500: retail automatic-shot item ranges.
    return id >= 1463 && id <= 1467 || id === 1835 || id >= 2509 && id <= 2514 || id >= 3947 && id <= 3952 || id >= 5789 && id <= 5790 || id >= 6645 && id <= 6647;
}
