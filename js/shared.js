// User.jsの機能には直接使用されていませんが、既存のcontrol.jsとの整合性のため残します。
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}