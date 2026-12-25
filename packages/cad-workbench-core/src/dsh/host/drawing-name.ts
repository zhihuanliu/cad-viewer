/** File names must be portable between the browser and the workspace host. */
export function acapValidDrawingName(name: string) {
  return (
    name.trim().length > 0 &&
    name.length <= 255 &&
    !/[<>:"/\\|?*]/.test(name) &&
    !Array.from(name).some(char => char.charCodeAt(0) < 32) &&
    !/[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  )
}
