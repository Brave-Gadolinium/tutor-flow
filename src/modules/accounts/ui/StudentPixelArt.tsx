import type { CloudInventoryEntry, CloudShopSlot } from "../api/client";

const palette: Record<string, string> = { x: "#241f36", w: "#fffde5", y: "#ffda46", o: "#f58c2e", r: "#fb5451", b: "#ab3444", p: "#9862ff", v: "#5434ae", s: "#ffbc83", g: "#71da52", d: "#218060", a: "#50c7ff", t: "#3b65ae", m: "#985237" };
const sprites = {
  sword: `
.........xxx
........xwwx
.......xwwax
......xwwax
.....xwwax
.x..xwwax
xyxxwwax
.xyxxax
..xyxx
..xoxyx
.xox.xy x
xyx...x
.x`.replace(" ", ""),
  flame: `
.....xx
....xrx
....xrrx
..xx xrrx
..xrxrorxx
.xrrooorxrx
.xroooyoorx
xrooyyoorx
xrooywyyoox
.xoywwwyox
..xoyyyox
...xxxxx`.replace(" ", ""),
  coin: `
...xxxxx
..xwyyyox
.xwyyoyoox
.xwyowyyox
.xwyowyyo x
.xyyowyyo x
.xyyoooyox
..xyyyyox
...xxxxx`.replace(" ", ""),
  star: `
.....xx
....xyyx
....xwyx
xxxxwwyyxxxx
xwyyyyyyyyox
.xyyyyyyyox
..xyyyyyox
..xyyyyyo x
..xyyxxyo x
.xoxx..xxox
.xx......xx`.replaceAll(" ", ""),
  dragon: `
.....x.........x
.....xyx.....xyx
xx...xoyxxxxxyox...xx
xrx..xrorr rrorx..xrx
xbrxxrrrrrrrrrrxxrbx
xbbxrxxrrrrrrxxrxbbx
.xbxrwyxrrrrxywrxbx
..xxrrrxxxxxxrrrxx
...xrrxooxooxrrx
....xxooxooxxx
.....xwxxxxwx
......xrrrrx
.......xxxx`.replaceAll(" ", ""),
  hero: `
.........xxxxxxx
.......xxwwpppppxx
......xwpppppppppvx
.....xwppppyyypppvvx
....xwppppyoaoypppvvx
....xppppppyoyppppvvx
...xpppvxxxxxxxxxppvvx
...xppxxmmmmmmmmmxxvvx..xx
...xpxmmoommmommmmxvvx.xwx
...xvxmmosmmsssmsmxvvxxwax
...xvxmsswsssswssmxvx.xwax
...xvxssxxssssxxssxvxxwax
...xvxsoxxssssxxosxvxxwax
....xxsssssssssssxxvxwax
..xxxrxssssmmsssxxrxxwax
.xrrrbrxxxxxxxxxrrbxxayxx
xrrbbxrrrrrrrrrrrbxxyyyox
xbxx.xpbbbyyybbbpvxxmxx
xx..xwpppxyoyxpppvxmx
...xssxpppxyxpppxssx
...xsxxmmmmoymmmxssx
....xxvpppppppvvvxx
.....xvvvxxxxvvvvx
.....xmmmx..xmmmx
....xmoomx..xmoomx
....xxxxxx..xxxxxx`,
  fox: `
x.......x
xox...xox
xosxxxsox
xooooooox..xx
xoxoooxox.xwx
xwwoxowwxxox
.xwwwwwxoox
..xoxxoxxx
..xx.xx`,
  chest: `
..xxxxxxxxxxxx
.xywwyyyyyyooyx
xyyrrrrrrrroyoyx
xyormmmmmmmoyoyx
xyommmmmmmmmyoyx
xyyyyyyyyyyyyyyx
xxxxxxxyyyxxxxxx
xyommmmyxymmyoyx
xyormmmyyymmyoyx
xyommmmmmmmmyoyx
xyyyyyyyyyyyyyyx
.xxxxxxxxxxxxxx`,
  boat: `
.......xx......
......xwwx.....
.....xwwwwx....
....xwwrwwx....
...xwwrrwwwx...
..xwwwwrwwwwx..
.xxxxxxxxxxxxx.
.xmymmmmmmmymx.
..xmmoomoommx..
...xxxxxxxxx...
..xaax....xaax.
...xx......xx..`,
  lock: `
....xxxxxxxxxxxx....
...xwwwwwwwwwwwwx...
...xwwwwwwwwwwwwx...
...xwwwwwxxxxwwwx...
...xwwwwxyyyyxwwx...
...xwwwwxyyyyxwwx...
...xwwwwxyyyyxwwx...
...xwwwwxyyyyxwwx...
..xxxxxxxxxxxxxxxx..
..xbbbbbbbbbbbbbbx..
..xbbyyyyyyyyyybbx..
..xbbyyyyxxyyyybbx..
..xbbyyyyxxyyyybbx..
..xbbyyyyxxyyyybbx..
..xbbyyyyxxyyyybbx..
..xbbyyyyxxyyyybbx..
..xbbyyyyyyyyyybbx..
..xbbbbbbbbbbbbbbx..
...xxxxxxxxxxxxxx...`,
};

export function StudentPixelArt({ name, className = "" }: { name: keyof typeof sprites; className?: string }) {
  const rows = sprites[name].trim().split("\n");
  const width = Math.max(...rows.map((row) => row.length));
  return <svg className={`tf-adventure-pixel ${className}`} viewBox={`0 0 ${width} ${rows.length}`} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
    {rows.flatMap((row, y) => [...row].map((pixel, x) => palette[pixel] ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={palette[pixel]} /> : null))}
  </svg>;
}
export function StudentAvatarArt({ equipped, companion = false }: { equipped: CloudInventoryEntry[]; companion?: boolean }) {
  const item = (slot: CloudShopSlot) => equipped.find((entry) => entry.item.slot === slot)?.item;
  const avatar = item("avatar"), frame = item("frame"), background = item("background"), badge = item("badge"), accessory = item("accessory");
  return <span className={`tf-adventure-avatar-art${background ? " has-background" : ""}${frame ? " has-frame" : ""}`} aria-hidden="true">
    {background && <span className="tf-adventure-avatar-layer tf-adventure-avatar-layer--background" data-layer="background" data-code={background.code} />}
    <span className="tf-adventure-avatar-art__sprite" data-layer="sprite">
      <StudentPixelArt name={avatar?.code === "avatar_fox" ? "fox" : "hero"} />
      {companion && avatar?.code !== "avatar_fox" && <StudentPixelArt name="fox" className="tf-adventure-avatar-art__fox" />}
    </span>
    {frame && <span className="tf-adventure-avatar-layer tf-adventure-avatar-layer--frame" data-layer="frame" data-code={frame.code}><i /><i /><i /><i /></span>}
    {badge && <span className="tf-adventure-avatar-art__badge tf-adventure-avatar-layer" data-layer="badge" data-code={badge.code}>{badge.title.slice(0, 1)}</span>}
    {accessory && <span className="tf-adventure-avatar-art__accessory tf-adventure-avatar-layer" data-layer="accessory" data-code={accessory.code}>{accessory.title.slice(0, 1)}</span>}
  </span>;
}
