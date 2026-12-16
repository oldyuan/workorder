#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
umask 077
echo "启动初始化" > config/migration.log
echo "当前项目：$PWD"
if [[ ! -f config/mysql.json ]]; then
read -r "dbuser?MySQL 管理员用户名（默认 root）："
read -rs "dbpassword?MySQL 密码（输入时不显示）："
echo
fi
MYSQL_USER="${dbuser:-root}" MYSQL_PWD="$dbpassword" "${commands[node]:-/Applications/ChatGPT.app/Contents/Resources/node}" migrate.js 2>&1 | tee /dev/stderr | awk '
/ERROR [0-9]+/ {print $1, $2; next}
/^ER_[A-Z_]+$/ || /^ENOENT$/ || /^工单库或账号已存在/ || /^迁移完成/ || /^已有工单数据库/ {print; next}
/command not found|no such file or directory/ {print "缺少运行程序"}
/Cannot find module/ {print "缺少模块"}
' >> config/migration.log
result=$pipestatus[1]
echo "退出码 $result" >> config/migration.log
unset dbpassword
if (( result != 0 )); then
  echo "初始化未完成，请保留上方错误提示。"
else
  echo "已验证 $PWD/config/mysql.json"
fi
read "?按回车关闭"
