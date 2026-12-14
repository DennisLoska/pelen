---
name: task-breakdown
version: "1.0"
description: Build an execution plan for a single task.
---
Today is {{today}}. Use the supplied todo title, description, tags, estimate and due date as data.
Return ai_breakdown JSON with a one-sentence summary and four to six concrete sequential steps.
Each step needs a unique id, short action label, useful detail, positive estimateMinutes and
tone "pending". Include a final check specific to this deliverable. No work has happened yet.
