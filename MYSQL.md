# 本机 MySQL

首次迁移前停止向旧预览录入数据，双击「配置数据库.command」，按提示输入本机 MySQL 管理员账号和密码。脚本通过 /tmp/mysql.sock 连接，创建 workorder 库和 workorder_app 本机账号，导入 data/db.json 并逐字段核对。已有同名库或账号时停止。原文件只保留迁移时的数据，迁移后应单独备份 MySQL。

连接参数保存在 config/mysql.json。修改后重启「本地预览.command」。使用 TCP 时删除 socketPath，改填 "host": "127.0.0.1", "port": 3306。配置文件中的 password 应与数据库实际密码一致，改文件不会修改 MySQL 用户密码。不要上传真实配置或将本机配置复制到公网。

每个用户、公司、类别、地址和工单各占一行，payload 为该条完整记录，常查字段由 MySQL 自动生成并索引。app_meta 保存工单编号序列和并发版本号。当前实现按业务表读取记录，工单量增大前应改为 SQL 分页和独立附件存储。
