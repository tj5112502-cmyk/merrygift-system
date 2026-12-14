# Claude 专用入口

项目说明、协作规则、硬规则都在 AGENTS.md（所有 AI 共用一份，不要在这里另写一套）：

@AGENTS.md

Claude 补充：
- 和其他 AI 一样走分支 + PR，不直接推 main（main 有保护）。分支名用 `claude/<功能>`。
- 用户要求「上线」时：开 PR → 等检查通过 → 告诉机主合并（或经机主同意后用 `gh pr merge --squash` 合并）→ 合并后 Actions 自动部署，再做线上验证。
