// SPDX-License-Identifier: GPL-3.0-or-later
package hublocal;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.hubspot.jinjava.Jinjava;
import com.hubspot.jinjava.interpret.RenderResult;
import com.hubspot.jinjava.interpret.TemplateError;
import java.io.File;
import java.util.List;
import java.util.Map;

/** Reads cases.json, renders each template with Jinjava, writes results as JSON to stdout. */
public class Oracle {
  public static void main(String[] args) throws Exception {
    ObjectMapper mapper = new ObjectMapper();
    List<Map<String, Object>> cases = mapper.readValue(new File(args[0]), List.class);
    Jinjava jinjava = new Jinjava();
    ArrayNode out = mapper.createArrayNode();
    for (Map<String, Object> c : cases) {
      @SuppressWarnings("unchecked")
      Map<String, Object> ctx = (Map<String, Object>) c.getOrDefault("context", Map.of());
      ObjectNode r = out.addObject();
      r.put("name", (String) c.get("name"));
      try {
        RenderResult res = jinjava.renderForResult((String) c.get("template"), ctx);
        r.put("output", res.getOutput());
        ArrayNode errs = r.putArray("errors");
        for (TemplateError e : res.getErrors()) errs.add(e.getSeverity() + ": " + e.getMessage());
      } catch (Exception e) {
        r.putNull("output");
        r.putArray("errors").add("EXCEPTION: " + e);
      }
    }
    System.out.println(mapper.writerWithDefaultPrettyPrinter().writeValueAsString(out));
  }
}
