
function adminOptions(stage, id) {
  if (stage === "membership") {
    return [[
      { text: "✅ ALLOW", callback_data: `ma:${id}` },
      { text: "🔄 REJECT GROUP", callback_data: `mg:${id}` },
      { text: "❌ REJECT MEMBERSHIP", callback_data: `mr:${id}` }
    ]];
  }

  return [[
    { text: "✅ ALLOW", callback_data: `va:${id}` },
    { text: "❌ REJECT", callback_data: `vr:${id}` }
  ]];
}
