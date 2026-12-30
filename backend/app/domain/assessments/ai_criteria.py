"""Spec 024: shipped criteria for the personal and the team analysis. Pure.

HR edits these per company (versioned in ``assessment_ai_criteria``); the fixed
rules in the frame of each prompt always win over them.
"""

KINDS = ("personal", "team")
BODY_MAX = 20000

DEFAULT_PERSONAL = """Goal
Help the employee understand their own preferences and tendencies, and turn them into practical steps at work.

How to read the results
- On a 1 to 10 scale, 8 and above is a clear tendency, 5 to 7 is balanced, and 4 and below is a weaker tendency. A lower score is not a fault.
- Look at how the results fit together (traits, interests, career aspiration, orientation and the monthly check-ins). Do not explain them one by one.
- When two results point in different directions, say so plainly and describe when each may show at work.
- Speak of a change over time only when the same topic was answered in more than one month.

Strengths
- Choose the strengths that help most in the employee's current job title and team.
- Describe each strength as something people could see at work.

Working style
- Describe how the employee may prefer to plan, decide, communicate and work with others.

Tasks and environments that suit them
- Name kinds of tasks and working conditions, not other jobs or departments.

Growth areas
- Choose at most three. Write each one as a skill to build, with the situation where it would help.

Next steps
- Suggest small steps the employee can try in normal work during the next month.
- Prefer practice at work, feedback and a conversation with a manager or colleague over courses. Do not name paid courses or websites.

Tone
- Warm, clear and respectful. Simple words and short sentences. Offer possibilities, not verdicts."""

DEFAULT_TEAM = """Goal
Help HR understand how the mix of traits and interests in a team may support its work, and where the team may need support.

How to read the results
- Look at the spread as well as the average. A wide spread means different preferences in the same team; a narrow spread means similar ones.
- On a 1 to 10 scale, 8 and above is a clear tendency, 5 to 7 is balanced, and 4 and below is a weaker tendency. A lower score is not a fault.
- Mention a check-in trend only when there is more than one month of answers.

Strengths of the mix
- Describe what the combination makes easier, such as planning, new ideas, teamwork or careful work.

Gaps
- Describe kinds of work that few people in the team may naturally prefer, and one way to cover each.

What to watch
- Name at most three points to follow next month, each with a simple action for HR.

Tone
- Neutral and practical. Describe the team as a whole, never a person."""

DEFAULTS = {"personal": DEFAULT_PERSONAL, "team": DEFAULT_TEAM}
