"""Exercise the standalone CRM skill without credentials or network access."""
import ast
from pathlib import Path
import unittest


skill = Path(__file__).resolve().parents[1] / ".agents/skills/sync-with-crm-ytge-skill/SKILL.md"
code = skill.read_text(encoding="utf8").split("```python\n")[1].split("```")[0]
tree = ast.parse(code)
tree.body = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "plan_groups"]
exec(compile(tree, str(skill), "exec"))


class Grouping(unittest.TestCase):
    def check_order(self, before, after):
        values = [["Name"]] + [["ADD NEW CHANNELS BELOW" if n == "|" else n] for n in before.split()]

        def plan():
            rows = [(n, {"Business Name": "@A"}) for n, (name,) in enumerate(values, 1)
                    if name in {"John", "Sarah", "Alex", "Jessica"}]
            return plan_groups(values, rows, 42)

        moves, expected = plan()
        for request in moves:
            move = request["moveDimension"]
            start = move["source"]["startIndex"]
            dest = move["destinationIndex"]
            values.insert(dest - int(start < dest), values.pop(start))
        self.assertEqual(values, expected)
        self.assertEqual([r[0] for r in values[1:]], ["ADD NEW CHANNELS BELOW" if n == "|" else n for n in after.split()])
        self.assertEqual(plan()[0], [])

    def test_anchor(self):
        self.check_order("John B | C Sarah D Alex E Jessica", "B | C Sarah Alex Jessica John D E")

    def test_above_only(self):
        self.check_order("John B Sarah | C", "B | John Sarah C")


if __name__ == "__main__":
    unittest.main()
