# Static guidance for each calculator page. Imported by build.py.
# Copy stays inside what that page already claims: published grids, pass marks named on the page,
# and the November 2, 2026 rule check. No invented cut-offs or outcomes.

GUIDES = {
"express-entry": {
 "measure": "This calculator estimates a Comprehensive Ranking System score out of 1,200 under the current rules and the November 3, 2026 rules (high-wage occupation and job offer points). It also shows the Federal Skilled Worker 67-point grid, whether the answers meet the published basics of Canadian Experience Class, Federal Skilled Worker and Federal Skilled Trades, and a proof-of-funds check. The factors are the ones IRCC publishes: age, education, language, Canadian and foreign work, and the extra points those rules allow.",
 "read": "CRS is a ranking score, not a pass mark. Compare the estimate with the latest Express Entry round, and read which program that round was for. The 67-point figure is only the Federal Skilled Worker eligibility grid. It is separate from CRS. The calculator uses what you type. It does not check the documents IRCC will ask for.",
 "faqs": [
  ("Is a CRS result an invitation to apply?", "No. IRCC invites people from the pool after a round. This number is an estimate from the published grid, using rules checked on November 2, 2026."),
  ("What does the 67-point result mean?", "It is the Federal Skilled Worker selection grid. Sixty-seven is the published minimum to be eligible for that program. Your CRS can be higher or lower than 67, and the two numbers answer different questions."),
  ("What if I am not sure of my NOC?", "Match the duties, not only the job title. The free NOC Requirements Checker lists education and licensing. The NOC Scanner ($4.99) lists which programs take that code, with the latest cut-off."),
 ],
 "nocs": [("31301", "Registered nurses"), ("21232", "Software developers"), ("72310", "Carpenters"), ("33102", "Nurse aides")],
},
"bc": {
 "measure": "This calculator estimates a Skills Immigration Registration System score out of 200 for the BC Provincial Nominee Program. The factors follow British Columbia's published Skills Immigration grid: directly related experience, education, language, the wage of the job offer, and the area of employment.",
 "read": "The score ranks a registration. It is not an invitation to apply. BC publishes draws with different scores by stream, so compare your estimate with a BC PNP round for the same stream. The wage and the location you enter change the points. A higher wage is not, by itself, a nomination.",
 "faqs": [
  ("Does a score near 200 mean I will be invited?", "200 is the top of the published grid, not a promise of an invitation. BC decides each draw."),
  ("Why does the wage change my score?", "BC's grid awards points for the offered wage compared with the median wage for that occupation. A different wage is a different score."),
  ("Is this my Express Entry CRS?", "No. Use the Express Entry calculator for CRS. This page is only the BC PNP SIRS score."),
 ],
 "nocs": [("31301", "Registered nurses"), ("21232", "Software developers"), ("42202", "Early childhood educators")],
},
"alberta": {
 "measure": "This calculator estimates an Alberta Advantage Immigration Program Worker Expression of Interest score out of 100. It uses the points grid Alberta publishes for that worker stream: work, education, language, job offer, family in Alberta, and the other factors on the form.",
 "read": "The score ranks you in Alberta's pool. It is not a nomination. Alberta's draws name a stream and a score, so a high score in a stream you do not qualify for is not an invitation. Enter a job offer, a family connection, or a licence only if you can document it.",
 "faqs": [
  ("Is 100 a pass mark?", "100 is the top of the published Worker EOI grid, not a pass mark and not a nomination."),
  ("Does an Alberta relative guarantee points?", "Only the relationships the grid lists, and only when that person is a citizen or permanent resident, as the form describes. A friend is not the same factor."),
  ("Can I use this for a Rural Renewal stream?", "This page scores the Worker EOI grid. Rural Renewal and other streams have their own rules. Read the stream notes before you rely on the number."),
 ],
 "nocs": [("21232", "Software developers"), ("72310", "Carpenters"), ("33102", "Nurse aides")],
},
"saskatchewan": {
 "measure": "This calculator estimates a SINP International Skilled Worker points assessment for the Employment Offer, Occupation In-Demand and Saskatchewan Express Entry subcategories. Saskatchewan publishes 60 as the points pass mark on this assessment.",
 "read": "A result of 60 or more means the answers meet that published points threshold. It is not a nomination and not an invitation to apply. Occupation In-Demand and Express Entry also depend on whether your NOC is on Saskatchewan's list when you apply. The calculator does not check that list for you.",
 "faqs": [
  ("I scored 60. Am I nominated?", "No. Sixty is the published minimum on the points assessment. Saskatchewan still has to invite you, and your documents have to match the answers."),
  ("Do all three subcategories use this grid?", "The points assessment is shared. The job offer, the occupation list and Express Entry eligibility are not the same requirement. Read the subcategory you mean to use."),
  ("Where do I check the occupation?", "Start with the free NOC page for your code, then the NOC Scanner if you need every province that currently lists it."),
 ],
 "nocs": [("73300", "Transport truck drivers"), ("72106", "Welders"), ("63200", "Cooks")],
},
"manitoba": {
 "measure": "This calculator estimates a Manitoba Provincial Nominee Program Skilled Worker Expression of Interest ranking score out of 1,000. The factors follow Manitoba's published EOI grid: language, work, education, age, adaptability, and connection to the province.",
 "read": "Manitoba invites from the pool by stream. The number is a rank on that grid, not a nomination. A connection to Manitoba, such as work, study or close family, is a large part of the published grid. An overseas profile and a profile with Manitoba experience are not the same stream, even if some factors look alike.",
 "faqs": [
  ("What is a good score out of 1,000?", "There is no single pass mark on this page. Compare your estimate with the latest MPNP draw for the stream you used."),
  ("Does a relative in Manitoba decide the result?", "Close family is one published factor. It does not replace language, work experience or the stream's other rules."),
  ("Is this the same as Express Entry?", "No. A Manitoba score is not a CRS score. Use the Express Entry calculator if you need CRS."),
 ],
 "nocs": [("33102", "Nurse aides"), ("63200", "Cooks"), ("42202", "Early childhood educators")],
},
"ontario": {
 "measure": "This calculator estimates an Expression of Interest score for the Ontario Immigrant Nominee Program Workforce Priority stream, the OINP stream described on the page as open in 2026, including the October 2026 earnings update the page already accounts for.",
 "read": "Ontario runs several streams with different rules. This page scores Workforce Priority only. It does not score Employer Job Offer or Human Capital streams. Compare the result with an Ontario draw for this stream, not with an Express Entry CRS cut-off.",
 "faqs": [
  ("Does this cover every OINP stream?", "No. It covers the Workforce Priority stream. Other Ontario streams use other criteria."),
  ("Why do earnings matter here?", "The stream's published grid uses earnings. The October 2026 update on the page changes how those earnings are scored. Use the figure you can show on documents."),
  ("Can a high CRS replace this score?", "No. CRS and this EOI score are different systems. A strong CRS does not fill in a Workforce Priority factor you do not have."),
 ],
 "nocs": [("31301", "Registered nurses"), ("21232", "Software developers"), ("62020", "Food service supervisors")],
},
"nova-scotia": {
 "measure": "Nova Scotia does not publish an EOI points grid for these streams. The checker compares your answers with the published basics of Skilled Worker, Nova Scotia Express Entry and Nova Scotia Graduate after the February 2026 consolidation.",
 "read": "A line that says the basics are met means the answers you typed line up with those published requirements. It is not a nomination. Nova Scotia can still refuse a file, ask for documents, or change a stream. Language, work experience and any job offer still have to match the stream you mean to use.",
 "faqs": [
  ("Why is there no score?", "Nova Scotia has not published a points grid for these streams. A checklist is the honest output."),
  ("Does meeting the basics mean I can apply today?", "Not by itself. The stream has to be open, your documents have to match, and Nova Scotia has to accept the file."),
  ("Which NOC should I use?", "Use the NOC whose duties match the job. The free NOC pages list requirements. The paid NOC Scanner adds programs and cut-offs."),
 ],
 "nocs": [("33102", "Nurse aides"), ("63200", "Cooks"), ("42202", "Early childhood educators")],
},
"new-brunswick": {
 "measure": "New Brunswick does not publish an EOI points grid on this page. The checker covers the published basics of the NB Skilled Worker pathways and NB Express Entry, including the 2026 sector limits described with the tool.",
 "read": "The result is a checklist, not a score and not an invitation. A sector limit can close a pathway even when the rest of the checklist passes. Read the stream note for the pathway you selected before you treat a pass as a next step.",
 "faqs": [
  ("What is a sector limit?", "New Brunswick can cap how many expressions of interest it takes in a sector. The page flags the 2026 limits it was built with. A later announcement can change them."),
  ("Is NB Express Entry the same as CRS?", "NB Express Entry uses Express Entry, but this page checks New Brunswick's published basics. Your CRS is on the Express Entry calculator."),
  ("Does a pass guarantee a nomination?", "No. The province still selects files. This tool only compares your answers with the published basics."),
 ],
 "nocs": [("63200", "Cooks"), ("73300", "Transport truck drivers"), ("33102", "Nurse aides")],
},
"pei": {
 "measure": "Prince Edward Island does not publish an EOI points grid or a minimum score. The checker covers the published basics of Critical Worker, Occupations in Demand, Skilled Workers and PEI Express Entry.",
 "read": "There is no number to beat on this page. PEI invites from its expression of interest pool and publishes the draw, not a stable pass mark. Use the result as a checklist, then read the latest PEI draw to see who was actually invited.",
 "faqs": [
  ("Why doesn't PEI show a score?", "PEI has not published a points grid or a minimum score for these streams. Inventing one would be misleading."),
  ("What is the difference between the workforce streams?", "Critical Worker, Occupations in Demand and Skilled Workers name different jobs and requirements. The checker keeps them separate. Pick the one that matches the job."),
  ("Does PEI Express Entry ignore CRS?", "No. You still have an Express Entry profile for that pathway. This page checks PEI's published basics, not your CRS."),
 ],
 "nocs": [("63200", "Cooks"), ("73300", "Transport truck drivers"), ("42202", "Early childhood educators")],
},
"newfoundland": {
 "measure": "Newfoundland and Labrador publishes priorities instead of a points grid. The checker covers the published basics of Skilled Worker, International Graduate and Express Entry Skilled Worker.",
 "read": "A checklist pass is not a nomination. The province invites against priorities that change. Compare the stream you used with the latest NLPNP draw rather than with a CRS cut-off from another program.",
 "faqs": [
  ("What does priority mean if there is no grid?", "The province says which groups it is selecting. This tool checks the published basics of each stream. It cannot know a future priority."),
  ("I studied in the province. Which stream is that?", "International Graduate is the stream aimed at that study. Skilled Worker is aimed at a job offer. The checker does not move you between them."),
  ("Is the Express Entry stream just CRS?", "It uses Express Entry, and it also has Newfoundland and Labrador's published requirements. Check CRS on the Express Entry calculator."),
 ],
 "nocs": [("33102", "Nurse aides"), ("63200", "Cooks"), ("72106", "Welders")],
},
"yukon": {
 "measure": "This calculator estimates Yukon's 2026 Expression of Interest score for an employer EOI, and it lists the published basics of the Skilled Worker, Critical Impact Worker and Express Entry streams.",
 "read": "The points rank an employer expression of interest. They are not a work permit and not a nomination. Yukon's intake is small. A score without an employer that meets the stream rules does not move an application.",
 "faqs": [
  ("Do I need an employer for this score?", "Yes. The EOI score is for an employer expression of interest. The stream basics on the page say when a job offer is required."),
  ("Is the Express Entry stream included in the points?", "The points are the employer EOI score. Express Entry eligibility is shown separately as stream basics. CRS itself is on the Express Entry calculator."),
  ("Can the score sit unused?", "A score is only an estimate of the published grid. Yukon still has to open an intake and select the EOI."),
 ],
 "nocs": [("33102", "Nurse aides"), ("73300", "Transport truck drivers"), ("63200", "Cooks")],
},
"northwest-territories": {
 "measure": "This calculator estimates a Northwest Territories Employer Driven stream Expression of Interest score out of 845, using the EOI model in place since March 2026.",
 "read": "845 is the top of that grid, not a score the program expects and not a guarantee of a draw. The stream needs an employer. Compare your estimate with an NTNP draw for the Employer Driven stream, not with a provincial grid from another territory.",
 "faqs": [
  ("Is 845 the pass mark?", "No. It is the maximum on the published grid. Draws use whatever score and stream the territory publishes that round."),
  ("What if I do not have an employer?", "The Employer Driven stream is built around an employer. Without one, the score does not describe an application you can submit in that stream."),
  ("Does this include Express Entry?", "This page is the Employer Driven EOI score. CRS is a different calculator."),
 ],
 "nocs": [("33102", "Nurse aides"), ("73300", "Transport truck drivers"), ("72106", "Welders")],
},
"rcip": {
 "measure": "This calculator estimates a community ranking score out of 125 and checks IRCC's published federal requirements for all 14 Rural Community Immigration Pilot communities. Where a community has published an occupation list or a wage floor, including the BC community lists this tool ships with, those rules are part of the check.",
 "read": "A community score and a federal checklist are two different gates. You can score well with a community and still miss a federal requirement, or the reverse. The recommendation has to come from the community. This calculator cannot issue that recommendation. Use the score to see how the published grid treats age, language, education and work, then confirm the community still lists your NOC.",
 "faqs": [
  ("Does the same score apply in every community?", "The ranking factors are the shared RCIP grid, out of 125. A community can still limit occupations or set a wage. Those extras show where that community has published them."),
  ("What is the federal part?", "IRCC's published requirements for the pilot, separate from the community's ranking score. Both have to be met. The community must also recommend you."),
  ("How do I see if my job is listed?", "Open the free NOC page, then run the NOC Scanner ($4.99) for the programs and communities that take that code, including the latest cut-off."),
 ],
 "nocs": [("33102", "Nurse aides"), ("63200", "Cooks"), ("42202", "Early childhood educators"), ("73300", "Transport truck drivers")],
},
"fcip": {
 "measure": "This calculator estimates a community ranking score out of 125 and checks IRCC's published federal requirements for the six Francophone Community Immigration Pilot communities. French at NCLC 5 is a federal requirement.",
 "read": "NCLC 5 is a threshold. If the French result is below that, the federal FCIP rules are not met, whatever the community score says. The community still has to recommend you. This page does not issue that recommendation.",
 "faqs": [
  ("Can English replace the French requirement?", "No. FCIP requires French at NCLC 5. English may still matter for the job, but it does not replace that French result."),
  ("Is the score out of 125 a pass mark?", "125 is the top of the ranking grid, not a pass mark. The community decides who it recommends, and IRCC applies the federal rules."),
  ("Which communities are included?", "The six communities the pilot publishes. The calculator labels the one you select. It does not add communities that are not in the pilot."),
 ],
 "nocs": [("42202", "Early childhood educators"), ("31301", "Registered nurses"), ("63200", "Cooks")],
},
}
