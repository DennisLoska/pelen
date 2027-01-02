/** One message that uses every Markdown feature the kit is measured against. */
export const MARKDOWN_FEATURES = `# Heading 1

## Heading 2

Setext heading
---

**bold** __also bold__ *italic* _also italic_ ***both*** ___both too___
~~struck~~ ~struck too~ snake_case_name stays, and so does ~/a and ~/b.

Inline \`code\`, \`\`with a \` backtick\`\`, an entity &amp; &#169;, an escape \\$5.

A hard\\
break.

- one
  - nested
    1. deeper
- [x] done
- [ ] open

1. first

   \`\`\`bash
   echo in a list
   \`\`\`

2. second

| Left | Center | Right |
|:-----|:------:|------:|
| a    | \`b\`    | c     |

> A quote
that continues lazily.

> [!WARNING]
> Careful.

---

    indented code

\`\`\`ts
const x = 1;
\`\`\`

[bare](https://example.com/a) [titled](https://example.com/b "A title") [reference][ref] [ref]
https://example.com/bare. <https://example.com/angle> <dev@example.com> mailto:ops@example.com

![a local image](/files/cat.png "Cat")
![a local video](/files/clip.mp4)
[a linked video file](/api/file?path=/home/me/demo.webm)
[a remote video](https://videos.example.com/remote.mp4)

A footnote.[^note]

<script>alert(1)</script>

[ref]: https://example.com/ref "Reference"
[^note]: The footnote text.
`;
