import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { add, can, diffTree, flatten, indent, isSafeUrl, move, newNode, outdent, remove, toNodes, toPayload, update, type MenuItem, type MenuNode } from "./menu-tree.ts";

const I = (id: string, items: MenuItem[] = [], over: Partial<MenuItem> = {}): MenuItem => ({ id, title: id, type: "HTTP", url: `/${id}`, resourceId: null, tags: [], items, ...over });
/** a, b(b1(b2), c1), c */
const tree = () => toNodes([I("a"), I("b", [I("b1", [I("b2")]), I("c1")]), I("c")]);
const shape = (n: MenuNode[]): string => n.map((x) => x.key + (x.items.length ? `(${shape(x.items)})` : "")).join(",");
const at = (n: MenuNode[], key: string) => flatten(n).find((f) => f.node.key === key)!;

describe("thao tác cây menu", () => {
  it("lên, xuống: chỉ trong cùng cấp, mục con đi theo, ở đầu/cuối thì đứng yên", () => {
    assert.equal(shape(move(tree(), "b", "up")), "b(b1(b2),c1),a,c");
    assert.equal(shape(move(tree(), "b", "down")), "a,c,b(b1(b2),c1)");
    assert.equal(shape(move(tree(), "c1", "up")), "a,b(c1,b1(b2)),c");
    const t = tree();
    assert.equal(move(t, "a", "up"), t);
    assert.equal(move(t, "c1", "down"), t);
  });

  it("thụt vào: thành con cuối của mục ngay trên", () => {
    assert.equal(shape(indent(tree(), "c")), "a,b(b1(b2),c1,c)");
    assert.equal(shape(indent(tree(), "c1")), "a,b(b1(b2,c1)),c");
    const t = tree();
    assert.equal(indent(t, "a"), t);
  });

  it("đưa ra ngoài: đứng ngay sau cha cũ, mang theo mục con", () => {
    assert.equal(shape(outdent(tree(), "b1")), "a,b(c1),b1(b2),c");
    assert.equal(shape(outdent(tree(), "b2")), "a,b(b1,b2,c1),c");
    const t = tree();
    assert.equal(outdent(t, "a"), t);
  });

  it("khoá thao tác làm cây sâu quá 3 cấp", () => {
    const t = tree();
    // b đã có 3 cấp, thụt vào a sẽ thành 4.
    assert.equal(can.indent(at(t, "b")), false);
    assert.equal(indent(t, "b"), t);
    const u = toNodes([I("x", [I("x1", [I("x2"), I("x3")])])]);
    assert.equal(can.indent(at(u, "x3")), false);
    assert.equal(can.addChild(at(t, "b2")), false);
    assert.equal(can.addChild(at(t, "b1")), true);
    assert.equal(add(t, "b2", [newNode({ title: "n", type: "CATALOG", url: null, resourceId: null })]), t);
  });

  it("thêm, sửa, xoá đúng chỗ; xoá mục cha xoá cả con", () => {
    const n = newNode({ title: "Pet Neckwear", type: "COLLECTION", url: "/collections/x", resourceId: "gid://shopify/Collection/1" });
    assert.equal(shape(add(tree(), "a", [n])), `a(${n.key}),b(b1(b2),c1),c`);
    assert.equal(shape(add(tree(), null, [n])), `a,b(b1(b2),c1),c,${n.key}`);
    assert.equal(shape(remove(tree(), "b")), "a,c");
    assert.equal(at(update(tree(), "b2", { title: "mới" }), "b2").node.title, "mới");
  });

  it("giữ nguyên loại mục lạ và id khi di chuyển, mục mới không có id", () => {
    const page = I("p", [], { type: "METAOBJECT", url: "/pages/x", resourceId: "gid://shopify/Metaobject/1" });
    const t = add(outdent(indent(toNodes([I("a"), page]), "p"), "p"), "p", [newNode({ title: "n", type: "CATALOG", url: "/collections/all", resourceId: null })]);
    assert.deepEqual(toPayload(t)[1], { id: "p", title: "p", type: "METAOBJECT", url: "/pages/x", resourceId: "gid://shopify/Metaobject/1", items: [{ title: "n", type: "CATALOG", url: "/collections/all", resourceId: null, items: [] }] });
  });

  it("tóm tắt thay đổi: mục chỉ bị đẩy chỗ không tính là di chuyển", () => {
    const b = tree();
    assert.deepEqual(diffTree(b, tree()), { added: 0, changed: 0, moved: 0, removed: 0 });
    assert.deepEqual(diffTree(b, move(b, "a", "down")), { added: 0, changed: 0, moved: 1, removed: 0 });
    assert.deepEqual(diffTree(b, remove(b, "a")), { added: 0, changed: 0, moved: 0, removed: 1 });
    assert.deepEqual(diffTree(b, remove(b, "b")), { added: 0, changed: 0, moved: 0, removed: 4 });
    const n = newNode({ title: "n", type: "CATALOG", url: null, resourceId: null });
    assert.deepEqual(diffTree(b, update(indent(add(b, null, [n]), "c"), "a", { title: "z" })), { added: 1, changed: 1, moved: 1, removed: 0 });
  });

  it("link: chặn javascript:, http: và //", () => {
    assert.deepEqual(["/a", "https://a.com"].map(isSafeUrl), [true, true]);
    assert.deepEqual(["javascript:alert(1)", "http://a.com", "//a.com", "a b", "#"].map(isSafeUrl), [false, false, false, false, false]);
  });
});
