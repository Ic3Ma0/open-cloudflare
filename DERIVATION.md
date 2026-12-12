# cloudflare-fetch

本项目由 `cffetch 0.6.1` 于 2026-12-12 独立拆分而来。

原始工具继续保留在原目录，本仓库只包含 Cloudflare 浏览器通道。拆分时已移除：

- SafeLine（雷池）通道
- WAF Payload 知识库
- 载荷变异器
- WAF 差分验证命令
- 知识库数据、构建脚本和 WAF 示例
- 运行期证据、Cookie、浏览器 profile 和历史备份

本项目默认启用失败关闭的 scope 检查。发布到 GitHub 前必须确认仓库可见性和项目安全边界；不要公开包含可直接复用的挑战绕过能力。
