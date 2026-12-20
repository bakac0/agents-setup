---
name: drawio
description: Create, revise or validate editable draw.io or diagrams.net diagrams when the user requests a .drawio file or supplies one for editing.
---

# Build an editable diagram

1. Identify the question the diagram answers. List verified components, connections, labels and direction from the supplied material. Separate current and proposed behavior. For an edit, inspect existing pages, IDs, layers and styles first. Preserve unrelated content and links. Use a local compatible editor for compressed pages.
2. Lay out one main flow per page. Align related shapes, reserve space for labels, and route return paths around the main flow. Label decision exits and distinguish boundaries with text as well as color. Use native editable shapes and attached connectors.
3. For a new file use uncompressed XML with `mxfile` containing named `diagram` pages. Each page contains `mxGraphModel` and a `root` with `<mxCell id="0"/>` and `<mxCell id="1" parent="0"/>`. Give each shape a unique ID, `vertex="1"`, a layer or group parent and an `mxGeometry` with position, size and `as="geometry"`. Give connectors `edge="1"`, parent, source and target IDs and `<mxGeometry relative="1" as="geometry"/>`. Escape XML attributes.
4. Parse the saved XML locally. Verify page and cell IDs, parent references, attached endpoints and the intended node and edge list. Open or render every changed page locally when possible. Check clipping, crossings, label overlap and arrow direction. State any missing visual check. Return the editable source and any requested export. Keep private diagrams off external rendering services.
